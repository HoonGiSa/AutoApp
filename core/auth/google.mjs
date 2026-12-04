import {createHash, randomBytes} from 'node:crypto';

// 구글 로그인(OAuth 2.0 웹 서버 방식 + PKCE)에서 구글과 주고받는 부분만 둡니다.
// 1) loginUrl: 구글 로그인 화면 주소를 만듭니다 (state·code_challenge 포함).
// 2) exchangeCode: 돌아온 code를 서버에서 구글에 보내 사용자 정보(id_token)로 바꿉니다.
// id_token은 구글 토큰 주소에서 HTTPS로 직접 받은 것이라 서명 검증 없이 내용을 믿어도 됩니다 (구글 OpenID 안내).
// 대신 발급자·받는 쪽(client_id)·만료·이메일 확인 여부를 검사합니다.
// 클라이언트 보안 비밀번호는 서버 .env에만 있고, 오류 메시지·로그에 담지 않습니다.

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

export class LoginError extends Error {
  // code는 로그인 화면이 알아듣는 짧은 이름 (예: 'google-failed'), 사용자에게 원인 문구로 바뀝니다.
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const base64url = bytes => Buffer.from(bytes).toString('base64url');

// 로그인 한 번에 쓰는 무작위 값: state(요청 위조 방지), verifier(PKCE, code를 가로채도 못 쓰게)
export function newLoginAttempt() {
  return {state: base64url(randomBytes(24)), verifier: base64url(randomBytes(32))};
}

export function loginUrl({clientId, redirectUri, state, verifier}) {
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return `${AUTH_URL}?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account', // 계정이 여러 개면 고르게 함
  })}`;
}

function readIdToken(idToken) {
  const part = typeof idToken === 'string' ? idToken.split('.')[1] : null;
  if (!part) throw new LoginError('google-failed');
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    throw new LoginError('google-failed');
  }
}

// code → {subject, email, name}. post(url, form)는 테스트에서 가짜 구글로 바꿉니다.
export async function exchangeCode({code, verifier, clientId, clientSecret, redirectUri, now = Date.now(), post = postForm}) {
  let data;
  try {
    data = await post(TOKEN_URL, {code, code_verifier: verifier, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code'});
  } catch {
    throw new LoginError('google-failed');
  }
  const claims = readIdToken(data?.id_token);
  if (!ISSUERS.includes(claims.iss) || claims.aud !== clientId || !(claims.exp * 1000 > now) || typeof claims.sub !== 'string') {
    throw new LoginError('google-failed');
  }
  if (claims.email_verified !== true || typeof claims.email !== 'string') throw new LoginError('email-unverified');
  return {subject: claims.sub, email: claims.email.toLowerCase(), name: typeof claims.name === 'string' ? claims.name : ''};
}

async function postForm(url, form) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`구글 토큰 요청 실패 (${response.status})`); // 응답 본문(비밀값 가능)은 담지 않음
  return data;
}
