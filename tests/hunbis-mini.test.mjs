import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {createMiniLab, DATA_MAX, FRAME_POLICY, LAB_APPS} from '../core/hunbis/mini.mjs';
import {readFile} from 'node:fs/promises';
import {PAGE_EXTRA} from '../core/app.mjs';

// 미니앱 시제품: 가두는 틀의 정책과 앱별 데이터. (실제로 막히는지는 브라우저로 확인 — 관리자 › 미니앱 시제품의 점검)

function setup() {
  const db = openDb(':memory:');
  const accounts = createAccountStore(db);
  const make = (email, subject) => accounts.createAccount({email, name: email[0], role: 'admin', features: [], provider: 'google', subject});
  const lab = createMiniLab({db});
  const route = (method, name) => lab.routes.find(r => r.method === method && r.path === `/api/mini/lab/${name}`);
  const data = (account, app) => route('GET', 'data').handle({url: new URL(`http://x/?app=${app}`), account}).value;
  const save = (account, app, value) => route('POST', 'data').handle({body: {app, value}, account});
  return {lab, route, data, save, me: make('a@example.com', 'g0'), other: make('b@example.com', 'g1')};
}

test('the frame has no origin of its own and nowhere to send anything', async () => {
  const rules = Object.fromEntries(FRAME_POLICY.split(';').map(rule => { const [name, ...values] = rule.trim().split(' '); return [name, values.join(' ')]; }));
  assert.equal(rules['default-src'], "'none'");
  assert.equal(rules['connect-src'], "'none'");
  assert.equal(rules['form-action'], "'none'");
  assert.ok(!/https?:|\*|'self'/.test(FRAME_POLICY.replace("frame-ancestors 'self'", '')), '바깥 주소도 하루 주소도 허락하지 않음');
  assert.ok(!rules.sandbox.includes('allow-same-origin') && !rules.sandbox.includes('top-navigation') && !rules.sandbox.includes('popups'));
  // 화면 쪽 틀도 같은 제한 (두 겹)
  const host = await readFile(new URL('../public/admin/mini/host.js', import.meta.url), 'utf8');
  assert.equal(/setAttribute\('sandbox', '([^']*)'\)/.exec(host)[1], rules.sandbox);
});

test('only admins, only known apps; the bridge comes before the app\'s own code', async () => {
  const t = setup();
  assert.ok(t.lab.routes.every(route => route.access === 'admin' && route.core));
  for (const app of Object.keys(LAB_APPS)) {
    const got = {};
    await t.route('GET', 'frame').handle({url: new URL(`http://x/?app=${app}&theme=dark`), res: {writeHead: (status, headers) => Object.assign(got, {status, headers}), end: html => { got.html = html; }}});
    assert.equal(got.headers['Content-Security-Policy'], FRAME_POLICY);
    assert.ok(got.html.includes('data-theme="dark"') && got.html.indexOf('window.haru') < got.html.indexOf('<body>'));
  }
  await assert.rejects(t.route('GET', 'frame').handle({url: new URL('http://x/?app=../../.env'), res: {}}), {status: 404});
  assert.throws(() => t.data(t.me, 'constructor'), {status: 404});
});

test('each app keeps its own data, per account, up to a limit', () => {
  const t = setup();
  t.save(t.me, 'shop', [{name: '우유', done: false}]);
  t.save(t.me, 'check', {now: 1});
  assert.deepEqual(t.data(t.me, 'shop'), [{name: '우유', done: false}]);
  assert.equal(t.data(t.other, 'shop'), null);
  assert.throws(() => t.save(t.me, 'shop', 'a'.repeat(DATA_MAX)), {status: 413});
  assert.deepEqual(t.data(t.me, 'shop'), [{name: '우유', done: false}]);
});

test('outside views: only the mini page may show YouTube, and the app hands over just an id', async () => {
  assert.deepEqual(PAGE_EXTRA, {'/admin/mini/index.html': "; frame-src 'self' https://www.youtube-nocookie.com"});
  const t = setup();
  const got = {};
  await t.route('GET', 'frame').handle({url: new URL('http://x/?app=video'), res: {writeHead() {}, end: html => { got.html = html; }}});
  const videoId = new Function(`return ${/const videoId = (text => \{.*\});/.exec(got.html)[1]}`)();
  for (const link of ['M7lc1UVf-VE', 'https://youtu.be/M7lc1UVf-VE?si=abc', 'https://www.youtube.com/watch?app=desktop&v=M7lc1UVf-VE&t=3', 'https://youtube.com/shorts/M7lc1UVf-VE']) assert.equal(videoId(link), 'M7lc1UVf-VE');
  for (const link of ['', null, 'https://example.com/a', 'M7lc1UVf-VE"onload=x']) assert.equal(videoId(link), null);
  // 하루 화면도 번호 모양을 다시 확인
  const host = await readFile(new URL('../public/admin/mini/host.js', import.meta.url), 'utf8');
  assert.ok(host.includes('ok: id => /^[\\w-]{11}$/.test(id)'));
});

test('phone features go through the host, and only the app allowed to ask may use them', async () => {
  const host = await readFile(new URL('../public/admin/mini/host.js', import.meta.url), 'utf8');
  assert.match(host, /const MAY_ASK = \{device: Object\.keys\(ASKS\)\};/);
  assert.match(host, /if \(!\(MAY_ASK\[app\] \|\| \[\]\)\.includes\(what\)\) throw/);
  assert.match(host, /frame\.setAttribute\('allow', ''\)/, '틀에는 폰 기능을 직접 열어 주지 않음');
  assert.ok(!/coords\.(latitude|longitude)/.test(host), '시제품은 좌표를 넘기지 않음');
});
