import {createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ApiError} from './errors.mjs';
import {createPushStore} from './push-store.mjs';

// 백그라운드 알림(웹 푸시). 하루 앱이 꺼져 있거나 화면 밖이어도 휴대폰에 알림을 띄웁니다.
// 외부 라이브러리 없이 표준만 씁니다: 내용 암호화 RFC 8291(aes128gcm), 보내는 서버 증명 RFC 8292(VAPID, ES256).
// 아이폰은 홈 화면에 추가한 하루 앱(iOS 16.4 이상)에서만 받을 수 있어요.
//   GET  /api/push/key          서버 공개키 (브라우저가 구독할 때 씀) + 이 계정의 알림 기기 수
//   POST /api/push/subscribe    {subscription: {endpoint, keys: {p256dh, auth}}}  이 기기 알림 켜기
//   POST /api/push/unsubscribe  {endpoint}  이 기기 알림 끄기
//   POST /api/push/test         내 기기들에 시험 알림
// 서버 키(VAPID)는 처음 쓸 때 data/push-keys.json에 만들어 둡니다 (git 제외). 키를 바꾸면 모든 기기가 다시 구독해야 해요.

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const DEFAULT_KEYS_FILE = join(ROOT, 'data', 'push-keys.json');
const RECORD_SIZE = 4096;
const JWT_HOURS = 12;
const PER_USER_MAX = 10;
// 구독 주소로 받을 곳: 브라우저 회사의 푸시 서버만 (다른 주소로 요청을 보내게 만드는 것을 막음)
const PUSH_HOSTS = ['.push.apple.com', 'fcm.googleapis.com', 'android.googleapis.com', '.push.services.mozilla.com', '.notify.windows.com'];

const b64url = buf => Buffer.from(buf).toString('base64url');
const fromB64url = text => Buffer.from(String(text), 'base64url');

export function isPushEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== 'https:' || url.port) return false;
  return PUSH_HOSTS.some(host => host.startsWith('.') ? url.hostname.endsWith(host) : url.hostname === host);
}

// 서버 키: {publicKey: 65바이트 공개키(base64url), privateKey: KeyObject}
export function vapidFromJwk(jwk) {
  const publicKey = b64url(Buffer.concat([Buffer.from([4]), fromB64url(jwk.x), fromB64url(jwk.y)]));
  return {publicKey, privateKey: createPrivateKey({key: jwk, format: 'jwk'})};
}

export function generateVapidJwk() {
  const {privateKey} = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
  return privateKey.export({format: 'jwk'});
}

// 파일에서 읽고, 없으면 만들어 저장 (서버 한 대가 한 번만)
export function loadVapidKeys(file = DEFAULT_KEYS_FILE) {
  let jwk;
  try {
    jwk = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`알림 서버 키 파일을 읽지 못했어요: ${file}`);
    jwk = generateVapidJwk();
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, JSON.stringify(jwk), {mode: 0o600});
  }
  return vapidFromJwk(jwk);
}

// RFC 8291: 받는 기기의 공개키(p256dh)·비밀값(auth)으로 내용 암호화 → 보낼 본문
export function encryptPayload(payload, {p256dh, auth}, {salt = randomBytes(16), ecdh} = {}) {
  const receiverKey = fromB64url(p256dh);
  const authSecret = fromB64url(auth);
  if (receiverKey.length !== 65 || authSecret.length < 16) throw new Error('구독 키 형식이 올바르지 않아요.');
  const sender = ecdh || createECDH('prime256v1');
  if (!ecdh) sender.generateKeys();
  const senderKey = sender.getPublicKey();
  const shared = sender.computeSecret(receiverKey);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), receiverKey, senderKey]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header[20] = senderKey.length;
  return Buffer.concat([header, senderKey, body]);
}

// RFC 8292: 이 알림을 우리 서버가 보냈다는 증명 (푸시 서버 주소마다)
export function vapidToken({endpoint, subject, privateKey, now = Date.now()}) {
  const head = b64url(JSON.stringify({typ: 'JWT', alg: 'ES256'}));
  const claims = b64url(JSON.stringify({aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + JWT_HOURS * 3600, sub: subject}));
  const signature = sign('sha256', Buffer.from(`${head}.${claims}`), {key: privateKey, dsaEncoding: 'ieee-p1363'});
  return `${head}.${claims}.${b64url(signature)}`;
}

export function pushSubject(env) {
  if (env.HARU_PUSH_SUBJECT) return env.HARU_PUSH_SUBJECT;
  const host = (env.ALLOWED_HOSTS || '').split(',').map(h => h.trim()).find(Boolean);
  return `https://${host || 'localhost'}`;
}

// 기기에 보낼 내용. 아이폰(애플)에는 '선언형 웹 푸시'(iOS 18.4+, webkit.org/blog/16535)를 함께 담음:
// 아이폰이 하루의 서비스 워커(sw.js)를 깨우지 않고 알림을 직접 띄움. 2026-12-24 출근 알림이 폰에는 닿았는데 워커가 멈춰 다음 알림이 올 때에야 같이 뜬 것 때문.
// web_push: 8030은 그 형식이라는 표시, navigate는 누르면 갈 곳(전체 주소라야 함). 더 옛 아이폰과 안드로이드는 지금처럼 워커가 title·body·url·tag를 읽음.
export function pushPayload(message, {endpoint, origin}) {
  if (!new URL(endpoint).hostname.endsWith('.push.apple.com')) return JSON.stringify(message);
  const {title, body = '', url = '/', tag} = message;
  return JSON.stringify({...message, web_push: 8030, notification: {title: title || '하루', body, navigate: new URL(url, origin).href, lang: 'ko', ...(tag ? {tag} : {})}});
}

// keys: 테스트에서 넣는 서버 키. 없으면 env.HARU_PUSH_KEYS_FILE(기본 data/push-keys.json)에서 처음 쓸 때 읽음.
export function createPush({db, env = process.env, keys = null, fetchImpl = fetch, now = Date.now, log = console}) {
  const store = createPushStore(db);
  let vapid = keys;
  const getKeys = () => (vapid ||= loadVapidKeys(env.HARU_PUSH_KEYS_FILE || DEFAULT_KEYS_FILE));
  const subject = pushSubject(env);
  const origin = `https://${(env.ALLOWED_HOSTS || '').split(',').map(h => h.trim()).find(Boolean) || 'localhost'}`; // 폰이 여는 하루 주소

  // 한 기기에 보내기 → 푸시 서버의 응답 코드
  async function sendOne(subscription, message) {
    const {publicKey, privateKey} = getKeys();
    const response = await fetchImpl(subscription.endpoint, {
      method: 'POST',
      headers: {
        TTL: '86400',
        Urgency: 'high',
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        Authorization: `vapid t=${vapidToken({endpoint: subscription.endpoint, subject, privateKey, now: now()})}, k=${publicKey}`,
      },
      body: encryptPayload(pushPayload(message, {endpoint: subscription.endpoint, origin}), subscription),
      signal: AbortSignal.timeout(15_000),
    });
    return response.status;
  }

  // 그 계정의 모든 기기에 알림 {title, body, url, tag} → 보낸 기기 수
  async function notifyUser(userId, message) {
    let sent = 0;
    for (const subscription of store.listFor(userId)) {
      const host = new URL(subscription.endpoint).hostname;
      try {
        const status = await sendOne(subscription, message);
        if (status === 404 || status === 410) {
          store.removeEndpoint(subscription.endpoint);
          log.log(`알림 구독 정리: ${host} (기기에서 꺼짐)`);
        } else if (status >= 200 && status < 300) {
          store.markSent(subscription.id, now());
          sent += 1;
        } else {
          log.error(`알림 보내기 실패: ${host} 응답 ${status}`);
        }
      } catch (error) {
        log.error(`알림 보내기 실패: ${host} (${error.name})`);
      }
    }
    return sent;
  }

  const routes = [
    {method: 'GET', path: '/api/push/key', access: 'user', handle: ({account}) => ({key: getKeys().publicKey, devices: store.listFor(account.id).length})},

    {method: 'POST', path: '/api/push/subscribe', access: 'user', handle: ({body, account, req}) => {
      const sub = body?.subscription;
      const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint : '';
      const {p256dh, auth} = sub?.keys || {};
      if (!isPushEndpoint(endpoint)) throw new ApiError(400, '이 브라우저의 알림 주소는 받을 수 없어요.');
      if (typeof p256dh !== 'string' || typeof auth !== 'string' || fromB64url(p256dh).length !== 65 || fromB64url(auth).length < 16) {
        throw new ApiError(400, '알림 구독 정보가 올바르지 않아요.');
      }
      store.save({userId: account.id, endpoint, p256dh, auth, userAgent: req?.headers?.['user-agent'] || '', now: now()});
      // 기기가 너무 많으면 오래된 것부터 정리
      const mine = store.listFor(account.id);
      for (const old of mine.slice(0, Math.max(0, mine.length - PER_USER_MAX))) store.removeEndpoint(old.endpoint);
      return {ok: true};
    }},

    {method: 'POST', path: '/api/push/unsubscribe', access: 'user', handle: ({body, account}) => {
      if (typeof body?.endpoint === 'string') store.remove(account.id, body.endpoint);
      return {ok: true};
    }},

    {method: 'POST', path: '/api/push/test', access: 'user', handle: async ({account}) => {
      if (!store.listFor(account.id).length) throw new ApiError(400, '알림을 켠 기기가 없어요. 먼저 이 기기에서 알림을 켜 주세요.');
      const sent = await notifyUser(account.id, {title: '하루', body: '알림이 잘 와요. 하루가 답을 마치면 이렇게 알려 드릴게요.', url: '/settings/notifications/', tag: 'haru-test'});
      if (!sent) throw new ApiError(502, '알림을 보내지 못했어요. 이 기기에서 알림을 다시 켜 주세요.');
      return {sent};
    }},
  ];

  return {routes: routes.map(route => ({...route, core: true})), notifyUser, store};
}
