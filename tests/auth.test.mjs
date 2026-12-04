import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../core/app.mjs';
import {createAuth} from '../core/auth/routes.mjs';
import {safeNext} from '../core/auth/session.mjs';
import {openDb} from '../core/db.mjs';

// 가짜 구글과 가짜 브라우저(쿠키 보관)로 로그인 흐름 전체를 시험합니다. 실제 구글에는 연결하지 않습니다.

const HOST = 'haru.example';
const ENV = {GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'test-secret', HARU_ADMIN_EMAIL: 'Owner@Example.com', ALLOWED_HOSTS: HOST};
const OWNER = {sub: 'g-owner', email: 'owner@example.com', name: '김주인'};
const PARTNER = {sub: 'g-partner', email: 'partner@example.com', name: '배우자'};

const idToken = claims => ['h', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'sig'].join('.');

function setup(env = ENV) {
  const db = openDb(':memory:');
  const google = {profile: null, claims: {}, calls: []};
  const post = async (url, form) => {
    google.calls.push({url, form});
    const {sub, email, name} = google.profile;
    return {id_token: idToken({iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, exp: Date.now() / 1000 + 3600, sub, email, name, email_verified: true, ...google.claims})};
  };
  const modules = ['transit', 'weather'].map(id => ({id, name: id, routes: [{method: 'GET', path: 'ping', handle: () => ({pong: id})}]}));
  const auth = createAuth({db, env, moduleIds: ['transit', 'weather'], post});
  const app = createApp({modules, env, auth});
  return {db, auth, app, google};
}

// 쿠키를 보관하는 가짜 브라우저
function browser(app) {
  const jar = {};
  async function request(path, {method = 'GET', body} = {}) {
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
    const req = {
      url: path, method,
      headers: {host: HOST, 'user-agent': 'Mozilla/5.0 (iPhone) Safari', 'content-type': 'application/json',
        cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ')},
      async *[Symbol.asyncIterator]() { yield* chunks; },
    };
    const result = {};
    await app.handler(req, {
      writeHead(status, headers) { Object.assign(result, {status, headers}); },
      end(text) { result.text = text; },
    });
    for (const line of [result.headers['Set-Cookie'] || []].flat()) {
      const [pair] = line.split(';');
      const [name, value] = pair.split('=');
      if (/Max-Age=0/.test(line)) delete jar[name];
      else jar[name] = value;
    }
    result.location = result.headers.Location;
    result.cookies = [result.headers['Set-Cookie'] || []].flat();
    try { result.body = JSON.parse(result.text); } catch {}
    return result;
  }
  return {jar, request, get: path => request(path), post: (path, body = {}) => request(path, {method: 'POST', body})};
}

async function googleLogin(env, client, profile, {next = '/', claims = {}} = {}) {
  env.google.profile = profile;
  env.google.claims = claims;
  const start = await client.get(`/api/auth/google/start?next=${encodeURIComponent(next)}`);
  const state = new URL(start.location).searchParams.get('state');
  return client.get(`/api/auth/google/callback?code=c-${profile.sub}&state=${state}`);
}

async function signedIn(env, profile, opts) {
  const client = browser(env.app);
  const done = await googleLogin(env, client, profile, opts);
  if (done.location.startsWith('/welcome/')) await client.post('/api/auth/welcome', {name: profile.name});
  return client;
}

test('login stays off until all three Google settings exist, and nothing breaks meanwhile', async () => {
  const env = setup({ALLOWED_HOSTS: HOST, GOOGLE_CLIENT_ID: 'x'});
  const client = browser(env.app);
  assert.deepEqual((await client.get('/api/auth/me')).body, {enabled: false, missing: ['GOOGLE_CLIENT_SECRET', 'HARU_ADMIN_EMAIL']});
  assert.equal((await client.get('/api/transit/ping')).status, 200, '기능은 지금처럼 열림');
  assert.equal((await client.get('/api/admin/accounts')).status, 503, '관리자 API는 설정 전엔 거절');
  assert.equal((await client.get('/api/auth/google/start')).status, 503);
  assert.equal((await client.get('/settings/')).status, 200, '화면도 로그인 화면으로 보내지 않음');
});

test('Google sign-in uses state + PKCE, and the owner email becomes the first admin', async () => {
  const env = setup();
  const client = browser(env.app);
  const start = await client.get('/api/auth/google/start?next=%2Ftransit%2F');
  const target = new URL(start.location);
  assert.equal(target.origin + target.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(target.searchParams.get('redirect_uri'), `https://${HOST}/api/auth/google/callback`);
  assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(target.searchParams.get('scope'), 'openid email profile');
  assert.match(start.cookies[0], /^haru_login=.+HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);

  env.google.profile = OWNER;
  const done = await client.get(`/api/auth/google/callback?code=abc&state=${target.searchParams.get('state')}`);
  assert.equal(done.location, '/welcome/?next=%2Ftransit%2F', '처음엔 환영 화면');
  assert.ok(done.cookies.some(c => /^haru_session=.+HttpOnly; SameSite=Lax; .*Secure$/.test(c)));
  assert.equal(client.jar.haru_login, undefined, '로그인용 임시 쿠키는 지움');
  assert.ok(env.google.calls[0].form.code_verifier, 'PKCE verifier를 구글에 보냄');
  assert.equal(env.google.calls[0].form.client_secret, 'test-secret');

  // 환영 화면을 마치기 전에는 다른 화면이 환영 화면으로 보냄
  assert.equal((await client.get('/')).location, '/welcome/?next=%2F');
  assert.equal((await client.post('/api/auth/welcome', {name: ' '})).status, 400);
  assert.deepEqual((await client.post('/api/auth/welcome', {name: '주인장', next: '/transit/'})).body, {ok: true, next: '/transit/'});
  assert.equal((await client.get('/')).status, 200);
  const me = (await client.get('/api/auth/me')).body;
  assert.equal(me.account.role, 'admin');
  assert.equal(me.account.name, '주인장');
  assert.deepEqual(me.account.features, ['transit', 'weather'], '훈비스는 기본으로 꺼짐');

  // DB에는 쿠키 원문이 아니라 해시만
  const stored = env.db.prepare('SELECT id FROM sessions').get().id;
  assert.notEqual(stored, client.jar.haru_session);
});

test('only invited emails can join; failures go back to the login screen with a reason', async () => {
  const env = setup();
  const stranger = browser(env.app);
  assert.equal((await googleLogin(env, stranger, PARTNER)).location, '/login/?error=not-invited');
  assert.equal(stranger.jar.haru_session, undefined);

  const owner = await signedIn(env, OWNER);
  assert.equal((await owner.post('/api/admin/invites', {email: 'Partner@Example.com'})).status, 200);
  assert.equal((await owner.post('/api/admin/invites', {email: 'owner@example.com'})).status, 400, '이미 가입한 이메일');
  assert.equal((await owner.post('/api/admin/invites', {email: 'not-an-email'})).status, 400);

  const partner = browser(env.app);
  assert.match((await googleLogin(env, partner, PARTNER)).location, /^\/welcome\//);
  const invites = (await owner.get('/api/admin/invites')).body.invites;
  assert.equal(invites[0].email, 'partner@example.com');
  assert.ok(invites[0].acceptedAt, '초대를 받은 것으로 표시');
  assert.equal((await owner.post('/api/admin/invites/delete', {email: 'partner@example.com'})).status, 400, '가입한 초대는 못 지움');

  const other = browser(env.app);
  const start = await other.get('/api/auth/google/start');
  assert.equal((await other.get('/api/auth/google/callback?code=x&state=forged')).location, '/login/?error=expired', 'state가 다르면 거절');
  assert.equal((await other.get(`/api/auth/google/callback?error=access_denied&state=${new URL(start.location).searchParams.get('state')}`)).location, '/login/?error=cancelled');
  assert.equal((await googleLogin(env, browser(env.app), OWNER, {claims: {email_verified: false}})).location, '/login/?error=email-unverified');
  assert.equal((await googleLogin(env, browser(env.app), OWNER, {claims: {aud: 'someone-else'}})).location, '/login/?error=google-failed');
  assert.equal((await googleLogin(env, browser(env.app), OWNER, {claims: {exp: 1}})).location, '/login/?error=google-failed');
});

test('pages send signed-out visitors to login; scripts and styles stay public', async () => {
  const env = setup();
  const client = browser(env.app);
  assert.equal((await client.get('/settings/display/')).location, '/login/?next=%2Fsettings%2Fdisplay%2F');
  assert.equal((await client.get('/')).location, '/login/?next=%2F');
  assert.equal((await client.get('/login/')).status, 200);
  assert.equal((await client.get('/style.css')).status, 200);
  assert.equal((await client.get('/api/transit/ping')).status, 401);
  assert.equal((await client.get('/api/modules')).status, 401);
  assert.equal((await client.get('/api/status')).status, 200);
  const owner = await signedIn(env, OWNER);
  assert.equal((await owner.get('/login/')).location, '/', '로그인한 사람은 로그인 화면 대신 홈');
  assert.equal(safeNext('//evil.example'), '/');
  assert.equal(safeNext('https://evil.example'), '/');
  assert.equal(safeNext('/\\evil.example'), '/');
  assert.equal(safeNext('/api/auth/logout'), '/');
  assert.equal(safeNext('/transit/?q=1'), '/transit/?q=1');
});

test('the server checks admin role and per-feature permission', async () => {
  const env = setup();
  const owner = await signedIn(env, OWNER);
  await owner.post('/api/admin/invites', {email: PARTNER.email});
  const partner = await signedIn(env, PARTNER);
  const partnerId = (await partner.get('/api/auth/me')).body.account.id;

  assert.equal((await partner.get('/api/admin/accounts')).status, 403);
  assert.equal((await partner.get('/api/transit/ping')).status, 200);
  assert.equal((await owner.post('/api/admin/account', {id: partnerId, features: ['weather', 'hunbis']})).status, 200);
  assert.equal((await partner.get('/api/transit/ping')).status, 403, '뺀 기능은 서버가 막음');
  assert.deepEqual((await partner.get('/api/modules')).body.modules.map(m => m.id), ['weather']);
  assert.deepEqual((await owner.get('/api/modules')).body.modules.map(m => m.id), ['transit', 'weather'], '관리자는 모든 기능');
  assert.equal((await owner.post('/api/admin/account', {id: partnerId, features: ['nope']})).status, 400);
  assert.equal((await owner.post('/api/admin/account', {id: partnerId, role: 'owner'})).status, 400);

  const list = (await owner.get('/api/admin/accounts?q=배우')).body;
  assert.deepEqual(list.accounts.map(a => a.email), [PARTNER.email]);
  assert.deepEqual(list.summary, {total: 2, active: 2, disabled: 0, admins: 1});
  assert.deepEqual(list.features, ['transit', 'weather', 'hunbis']);
});

test('disabling an account logs it out everywhere; the last admin is protected', async () => {
  const env = setup();
  const owner = await signedIn(env, OWNER);
  const ownerId = (await owner.get('/api/auth/me')).body.account.id;
  await owner.post('/api/admin/invites', {email: PARTNER.email});
  const partner = await signedIn(env, PARTNER);
  const partnerId = (await partner.get('/api/auth/me')).body.account.id;

  assert.equal((await owner.post('/api/admin/account', {id: ownerId, role: 'member'})).status, 400, '마지막 관리자');
  assert.equal((await owner.post('/api/admin/account', {id: ownerId, status: 'disabled'})).status, 400);
  assert.equal((await owner.post('/api/admin/account', {id: partnerId, status: 'disabled'})).status, 200);
  assert.equal((await partner.get('/api/auth/me')).body.account, null, '정지하면 바로 로그아웃');
  assert.equal((await googleLogin(env, browser(env.app), PARTNER)).location, '/login/?error=disabled');
  await owner.post('/api/admin/account', {id: partnerId, status: 'active'});
  assert.match((await googleLogin(env, browser(env.app), PARTNER)).location, /^\/(?!login)/, '다시 켜면 로그인 가능');
});

test('my account lists devices and login methods; I can log out one device, others, or this one', async () => {
  const env = setup();
  const phone = await signedIn(env, OWNER);
  const laptop = await signedIn(env, OWNER);
  const mine = (await phone.get('/api/account')).body;
  assert.equal(mine.sessions.length, 2);
  assert.equal(mine.sessions.filter(s => s.current).length, 1);
  assert.match(mine.sessions[0].userAgent, /iPhone/);
  assert.equal(mine.loginMethods[0].providerName, '구글');
  assert.equal(mine.loginMethods[0].label, OWNER.email);
  assert.equal((await phone.post('/api/account/login-methods/delete', {id: mine.loginMethods[0].id})).status, 400, '마지막 로그인 방법');
  assert.equal((await phone.post('/api/account/name', {name: 'x'.repeat(21)})).status, 400);
  assert.equal((await phone.post('/api/account/name', {name: '  새 이름 '})).status, 200);
  assert.equal((await laptop.get('/api/auth/me')).body.account.name, '새 이름');

  assert.equal((await phone.post('/api/account/sessions/delete-others')).body.count, 1);
  assert.equal((await laptop.get('/api/auth/me')).body.account, null, '다른 기기 로그아웃');
  const logout = await phone.post('/api/auth/logout');
  assert.ok(logout.cookies.some(c => /^haru_session=; .*Max-Age=0/.test(c)));
  assert.equal((await phone.get('/api/auth/me')).body.account, null);
});

test('when an admin unlinks someone\'s Google account, that Google account cannot sign back in', async () => {
  const env = setup();
  const owner = await signedIn(env, OWNER);
  await owner.post('/api/admin/invites', {email: PARTNER.email});
  const partner = await signedIn(env, PARTNER);
  const partnerId = (await partner.get('/api/auth/me')).body.account.id;
  const detail = (await owner.get(`/api/admin/account?id=${partnerId}`)).body;
  assert.equal(detail.loginMethods.length, 1);
  assert.equal(detail.sessions, 1);
  assert.equal((await owner.post('/api/admin/login-methods/delete', {userId: partnerId, id: detail.loginMethods[0].id})).status, 200);
  assert.equal((await partner.get('/api/auth/me')).body.account, null, '들어올 방법이 없으면 로그인도 끊김');
  assert.equal((await googleLogin(env, browser(env.app), PARTNER)).location, '/login/?error=unlinked');

  const ownerId = (await owner.get('/api/auth/me')).body.account.id;
  const own = (await owner.get(`/api/admin/account?id=${ownerId}`)).body.loginMethods[0];
  assert.equal((await owner.post('/api/admin/login-methods/delete', {userId: ownerId, id: own.id})).status, 400, '자기 마지막 방법은 못 끊음');
});

test('each account keeps its own settings and widgets on the server', async () => {
  const env = setup();
  const owner = await signedIn(env, OWNER);
  await owner.post('/api/admin/invites', {email: PARTNER.email, role: 'member'});
  const partner = await signedIn(env, PARTNER);
  const widgets = JSON.stringify([{id: 'w1', module: 'transit', type: 'commute', settings: {tripId: 't1'}}]);

  assert.equal((await owner.post('/api/account/data', {key: 'haru-home-widgets-v1', value: widgets})).status, 200);
  assert.equal((await owner.post('/api/account/data', {key: 'haru-settings-v1', value: '{"theme":"dark"}'})).status, 200);
  assert.deepEqual((await owner.get('/api/account/data')).body.values, {'haru-home-widgets-v1': widgets, 'haru-settings-v1': '{"theme":"dark"}'});
  assert.deepEqual((await partner.get('/api/account/data')).body.values, {}, '다른 계정 값은 안 보임');

  // 정해진 이름·JSON 객체·크기만 받음
  assert.equal((await owner.post('/api/account/data', {key: 'haru-secret', value: '{}'})).status, 400);
  assert.equal((await owner.post('/api/account/data', {key: 'haru-settings-v1', value: 'not json'})).status, 400);
  assert.equal((await owner.post('/api/account/data', {key: 'haru-settings-v1', value: '3'})).status, 400);
  assert.equal((await owner.post('/api/account/data', {key: 'haru-settings-v1', value: `{"a":"${'x'.repeat(70000)}"}`})).status, 400);

  // null이면 지움
  await owner.post('/api/account/data', {key: 'haru-settings-v1', value: null});
  assert.deepEqual(Object.keys((await owner.get('/api/account/data')).body.values), ['haru-home-widgets-v1']);

  assert.equal((await browser(env.app).get('/api/account/data')).status, 401, '로그인 전엔 거절');
});
