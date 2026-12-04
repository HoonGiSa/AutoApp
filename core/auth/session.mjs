// 로그인 쿠키 만들기·읽기·지우기.
// - haru_session: 로그인 세션 원문 (DB에는 해시만). 자바스크립트로 못 읽게(HttpOnly), 같은 사이트 이동에만(SameSite=Lax).
//   쿠키 자체는 오래(400일) 두고, 실제 유효기간(마지막 사용 후 90일)은 DB가 정합니다.
// - haru_login: 구글 로그인 중에만 잠깐(10분) 쓰는 state·PKCE 값.
// HTTPS 주소(미니PC Tailscale 주소)로 접속하면 Secure를 붙여 암호화된 연결에서만 보냅니다.

export const SESSION_COOKIE = 'haru_session';
export const LOGIN_COOKIE = 'haru_login';
const SESSION_MAX_AGE = 400 * 24 * 60 * 60;
const LOGIN_MAX_AGE = 10 * 60;

export function readCookies(header = '') {
  const cookies = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (name && !(name in cookies)) cookies[name] = part.slice(index + 1).trim();
  }
  return cookies;
}

// 로컬 개발 주소(127.0.0.1·localhost)만 http, 그 밖(Tailscale 주소)은 https로 봅니다.
export const isLocalHost = host => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(String(host));
export const originFor = host => `${isLocalHost(host) ? 'http' : 'https'}://${host}`;

function cookie(name, value, {host, maxAge}) {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (!isLocalHost(host)) parts.push('Secure');
  return parts.join('; ');
}

export const sessionCookie = (token, host) => cookie(SESSION_COOKIE, token, {host, maxAge: SESSION_MAX_AGE});
export const clearSessionCookie = host => cookie(SESSION_COOKIE, '', {host, maxAge: 0});
export const loginCookie = ({state, verifier, next}, host) =>
  cookie(LOGIN_COOKIE, Buffer.from(JSON.stringify({state, verifier, next})).toString('base64url'), {host, maxAge: LOGIN_MAX_AGE});
export const clearLoginCookie = host => cookie(LOGIN_COOKIE, '', {host, maxAge: 0});

export function readLoginCookie(value) {
  try {
    const data = JSON.parse(Buffer.from(value || '', 'base64url').toString('utf8'));
    return typeof data.state === 'string' && typeof data.verifier === 'string' ? data : null;
  } catch {
    return null;
  }
}

// 로그인 뒤 돌아갈 주소: 이 사이트 안의 경로만 (다른 사이트로 보내는 데 악용되지 않게)
export function safeNext(next) {
  return typeof next === 'string' && /^\/(?![/\\])[^\s]*$/.test(next) && next.length <= 300 && !next.startsWith('/api/') ? next : '/';
}
