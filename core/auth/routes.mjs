import {createAccountStore, cleanEmail, NAME_MAX, ROLES, STATUSES} from '../account-store.mjs';
import {ApiError} from '../errors.mjs';
import {createSettingsStore} from '../settings-store.mjs';
import {userDataRoutes} from '../user-data.mjs';
import {redirect, withCookies} from '../reply.mjs';
import {defaultFeatures, HUNBIS} from './access.mjs';
import {exchangeCode, LoginError, loginUrl, newLoginAttempt} from './google.mjs';
import {
  clearLoginCookie, clearSessionCookie, LOGIN_COOKIE, loginCookie, originFor, readCookies, readLoginCookie,
  safeNext, SESSION_COOKIE, sessionCookie,
} from './session.mjs';

// 로그인·내 계정·관리자 API와, 로그인 안 한 사람을 로그인 화면으로 보내는 화면 검사입니다.
// 켜지는 조건: 서버 .env에 GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, HARU_ADMIN_EMAIL이 모두 있을 때.
// 하나라도 비면 로그인을 끈 채(지금까지처럼 누구나 사용) 동작하고, 로그인 화면이 어떤 설정이 필요한지 알려줍니다.

export const AUTH_ENV = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'HARU_ADMIN_EMAIL'];
const CALLBACK_PATH = '/api/auth/google/callback';
// 로그인 없이 열 수 있는 화면
const OPEN_PAGES = ['/login/'];
// 로그인 없이 열리는 화면: 폰 홈 화면 위젯 앱이 띄우는 화면 (쿠키가 없음). 화면 자체엔 내용이 없고 주소의 위젯 토큰으로 자료를 받음
const TOKEN_PAGES = ['/widget/calendar/'];

// onAccountChange(account): 관리자가 계정의 역할·상태·기능 권한을 바꾸거나 계정을 지운 뒤 부름 (하루 자동 동기화, server.mjs)
// accountCleanup: 계정을 지울 때 같은 트랜잭션 안에서 부를 다른 저장소의 지우기 함수들 (메신저 대화 등)
// onAccountDelete(account): 계정을 지운 뒤 부름 (첨부 파일 폴더 삭제 등 DB 밖 정리)
export function createAuth({db, env = process.env, moduleIds = [], post, onAccountChange = () => {}, accountCleanup = [], onAccountDelete = () => {}}) {
  const missing = AUTH_ENV.filter(name => !env[name]?.trim());
  const enabled = missing.length === 0;
  const store = createAccountStore(db);
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  const adminEmail = cleanEmail(env.HARU_ADMIN_EMAIL);
  const allFeatures = [...moduleIds, HUNBIS];

  // 요청의 쿠키로 로그인한 계정을 찾습니다.
  function identify(req) {
    if (!enabled) return {account: null, sessionId: null};
    const token = readCookies(req.headers.cookie)[SESSION_COOKIE];
    const found = token ? store.findSession(token) : null;
    return found ? {account: found.account, sessionId: found.sessionId} : {account: null, sessionId: null};
  }

  // 화면(HTML) 요청 검사: 로그인 전이면 로그인 화면, 환영 화면을 안 마쳤으면 환영 화면으로 보냅니다.
  // 돌려주는 값은 보낼 주소, 그대로 보여줘도 되면 null.
  function gatePage(url, {account}) {
    if (!enabled) return null;
    const path = url.pathname.replace(/index\.html$/, '');
    const here = encodeURIComponent(url.pathname + url.search);
    if (TOKEN_PAGES.includes(path)) return null;
    if (OPEN_PAGES.includes(path)) return account ? (account.welcomed ? '/' : '/welcome/') : null;
    if (!account) return `/login/?next=${here}`;
    if (path === '/welcome/') return account.welcomed ? safeNext(url.searchParams.get('next')) : null;
    if (!account.welcomed) return `/welcome/?next=${here}`;
    return null;
  }

  const publicAccount = a => ({id: a.id, name: a.name, email: a.email, role: a.role, features: a.features, welcomed: a.welcomed});
  const requireName = name => {
    if (typeof name !== 'string') throw new ApiError(400, '이름을 적어 주세요.');
    return name;
  };
  const asUserError = fn => {
    try {
      return fn();
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, error.message);
    }
  };

  // ── 구글 로그인 ──
  function start({url, req}) {
    if (!enabled) throw new ApiError(503, `로그인 설정이 필요합니다: ${missing.join(', ')}`);
    const host = req.headers.host;
    const attempt = {...newLoginAttempt(), next: safeNext(url.searchParams.get('next'))};
    const target = loginUrl({clientId, redirectUri: originFor(host) + CALLBACK_PATH, ...attempt});
    return redirect(target, [loginCookie(attempt, host)]);
  }

  async function callback({url, req}) {
    const host = req.headers.host;
    const fail = code => redirect(`/login/?error=${code}`, [clearLoginCookie(host)]);
    if (!enabled) return fail('not-ready');
    const attempt = readLoginCookie(readCookies(req.headers.cookie)[LOGIN_COOKIE]);
    if (url.searchParams.get('error')) return fail('cancelled');
    const code = url.searchParams.get('code');
    if (!attempt || !code || attempt.state !== url.searchParams.get('state')) return fail('expired');

    let profile;
    try {
      profile = await exchangeCode({code, verifier: attempt.verifier, clientId, clientSecret, redirectUri: originFor(host) + CALLBACK_PATH, post});
    } catch (error) {
      if (error instanceof LoginError) return fail(error.code);
      throw error;
    }

    let account;
    const found = store.findByLogin('google', profile.subject);
    if (found) {
      if (found.account.status !== 'active') return fail('disabled');
      store.recordLogin(found.account.id, found.methodId, profile.email);
      account = found.account;
    } else {
      // 처음 보는 구글 계정: 같은 이메일 계정이 이미 있으면 관리자가 연결을 끊은 경우라 다시 붙이지 않습니다.
      if (store.getAccountByEmail(profile.email)) return fail('unlinked');
      const owner = profile.email === adminEmail;
      const invite = store.getInvite(profile.email);
      if (!owner && !invite) return fail('not-invited');
      account = store.createAccount({
        email: profile.email,
        name: profile.name,
        role: owner ? 'admin' : invite.role,
        features: defaultFeatures(moduleIds),
        provider: 'google',
        subject: profile.subject,
      });
      store.audit({userId: account.id, action: 'account.create', detail: {via: owner ? 'admin-email' : 'invite'}});
    }
    const token = store.createSession(account.id, req.headers['user-agent']);
    store.audit({userId: account.id, action: 'login', detail: {provider: 'google'}});
    const next = safeNext(attempt.next);
    return redirect(account.welcomed ? next : `/welcome/?next=${encodeURIComponent(next)}`, [sessionCookie(token, host), clearLoginCookie(host)]);
  }

  // ── 내 계정 ──
  function myAccount({account, sessionId}) {
    return {
      account: publicAccount(account),
      loginMethods: store.listLoginMethods(account.id),
      sessions: store.listSessions(account.id).map(s => ({...s, current: s.id === sessionId})),
    };
  }

  const routes = [
    {method: 'GET', path: '/api/auth/me', access: 'public', handle: ({account}) => {
      if (!enabled) return {enabled: false, missing};
      return {enabled: true, account: account ? publicAccount(account) : null}; // 로그인 전이면 account: null (오류 아님)
    }},
    {method: 'GET', path: '/api/auth/google/start', access: 'public', handle: start},
    {method: 'GET', path: CALLBACK_PATH, access: 'public', handle: callback},
    {method: 'POST', path: '/api/auth/logout', access: 'user', handle: ({account, sessionId, req}) => {
      store.deleteSession(sessionId);
      store.audit({userId: account.id, action: 'logout'});
      return withCookies({ok: true}, [clearSessionCookie(req.headers.host)]);
    }},
    {method: 'POST', path: '/api/auth/welcome', access: 'user', handle: ({account, body}) => {
      asUserError(() => store.finishWelcome(account.id, requireName(body?.name)));
      return {ok: true, next: safeNext(body?.next)};
    }},

    {method: 'GET', path: '/api/account', access: 'user', handle: myAccount},
    {method: 'POST', path: '/api/account/name', access: 'user', handle: ({account, body}) => {
      asUserError(() => store.setName(account.id, requireName(body?.name)));
      return {ok: true};
    }},
    {method: 'POST', path: '/api/account/sessions/delete', access: 'user', handle: ({account, sessionId, body, req}) => {
      if (!store.deleteUserSession(account.id, String(body?.id))) throw new ApiError(404, '로그인된 기기를 찾을 수 없어요.');
      store.audit({userId: account.id, action: 'session.delete'});
      // 지금 쓰는 기기를 끊었으면 쿠키도 지웁니다.
      return body.id === sessionId ? withCookies({ok: true, loggedOut: true}, [clearSessionCookie(req.headers.host)]) : {ok: true};
    }},
    {method: 'POST', path: '/api/account/sessions/delete-others', access: 'user', handle: ({account, sessionId}) => {
      const count = store.deleteOtherSessions(account.id, sessionId);
      store.audit({userId: account.id, action: 'session.delete-others', detail: {count}});
      return {ok: true, count};
    }},
    {method: 'POST', path: '/api/account/login-methods/delete', access: 'user', handle: ({account, body}) => {
      const method = asUserError(() => store.unlinkLoginMethod(account.id, String(body?.id)));
      store.audit({userId: account.id, action: 'login-method.unlink', detail: {provider: method.provider}});
      return {ok: true};
    }},

    // ── 관리자 ──
    {method: 'GET', path: '/api/admin/accounts', access: 'admin', handle: ({url}) => ({
      accounts: store.listAccounts({query: url.searchParams.get('q') || '', filter: url.searchParams.get('filter') || 'all'}),
      summary: store.summary(),
      features: allFeatures,
    })},
    {method: 'GET', path: '/api/admin/account', access: 'admin', handle: ({url}) => {
      const target = store.getAccount(url.searchParams.get('id') || '');
      if (!target) throw new ApiError(404, '계정을 찾을 수 없어요.');
      return {account: target, loginMethods: store.listLoginMethods(target.id), sessions: store.listSessions(target.id).length};
    }},
    {method: 'POST', path: '/api/admin/account', access: 'admin', handle: ({account, body}) => {
      const {id, role, status, features} = body || {};
      if (role !== undefined && !ROLES.includes(role)) throw new ApiError(400, '역할 값이 올바르지 않아요.');
      if (status !== undefined && !STATUSES.includes(status)) throw new ApiError(400, '상태 값이 올바르지 않아요.');
      if (features !== undefined && !(Array.isArray(features) && features.every(f => allFeatures.includes(f)))) {
        throw new ApiError(400, '기능 권한 값이 올바르지 않아요.');
      }
      const updated = asUserError(() => store.updateAccount(String(id), {role, status, features}, {by: account.id}));
      store.audit({userId: account.id, action: 'admin.account.update', detail: {target: updated.id, role, status, features}});
      onAccountChange(updated);
      return {account: updated};
    }},
    {method: 'POST', path: '/api/admin/account/delete', access: 'admin', handle: ({account, body}) => {
      const settings = createSettingsStore(db);
      const removed = asUserError(() => store.deleteAccount(String(body?.id), {by: account.id, cleanup: [settings.removeUser, ...accountCleanup]}));
      store.audit({userId: account.id, action: 'admin.account.delete', detail: {target: removed.id, name: removed.name}});
      onAccountDelete(removed);
      onAccountChange(removed);
      return {ok: true};
    }},
    {method: 'POST', path: '/api/admin/login-methods/delete', access: 'admin', handle: ({account, body}) => {
      // 다른 사람의 마지막 로그인 방법은 끊을 수 있지만, 자기 자신의 마지막 하나는 끊지 못합니다 (스스로 잠기지 않게).
      const keepLast = String(body?.userId) === account.id;
      const method = asUserError(() => store.unlinkLoginMethod(String(body?.userId), String(body?.id), {keepLast}));
      store.audit({userId: account.id, action: 'admin.login-method.unlink', detail: {target: body.userId, provider: method.provider}});
      return {ok: true};
    }},
    {method: 'GET', path: '/api/admin/invites', access: 'admin', handle: () => ({invites: store.listInvites()})},
    {method: 'POST', path: '/api/admin/invites', access: 'admin', handle: ({account, body}) => {
      asUserError(() => store.addInvite({email: body?.email, role: body?.role || 'member', by: account.id}));
      store.audit({userId: account.id, action: 'admin.invite.add', detail: {email: cleanEmail(body.email)}});
      return {invites: store.listInvites()};
    }},
    {method: 'POST', path: '/api/admin/invites/delete', access: 'admin', handle: ({account, body}) => {
      asUserError(() => store.removeInvite(body?.email));
      store.audit({userId: account.id, action: 'admin.invite.remove', detail: {email: cleanEmail(body.email)}});
      return {invites: store.listInvites()};
    }},

    // 계정별 저장 (설정·홈 위젯·저장한 길·날씨 지역): core/user-data.mjs
    ...userDataRoutes(db),
  ];

  // core: 로그인 기능의 경로 표시. 로그인이 꺼져 있으면 public이 아닌 경로는 '설정 필요'로 거절합니다 (app.mjs).
  return {enabled, missing, store, identify, gatePage, routes: routes.map(route => ({...route, core: true})), nameMax: NAME_MAX};
}
