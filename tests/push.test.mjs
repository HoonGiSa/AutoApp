import test from 'node:test';
import assert from 'node:assert/strict';
import {createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {createPush, encryptPayload, generateVapidJwk, isPushEndpoint, loadVapidKeys, vapidFromJwk, vapidToken} from '../core/push.mjs';

// 백그라운드 알림(웹 푸시): 내용 암호화(RFC 8291)를 받는 기기 입장에서 풀어 보고, 서버 증명(VAPID)을 검사합니다.

// 받는 기기(브라우저) 흉내: 공개키·비밀값을 만들고, 받은 본문을 풀어 봄
function fakeBrowser() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const keys = {p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url')};
  const decrypt = body => {
    const salt = body.subarray(0, 16);
    const rs = body.readUInt32BE(16);
    const idlen = body[20];
    const senderKey = body.subarray(21, 21 + idlen);
    const shared = ecdh.computeSecret(senderKey);
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), senderKey]);
    const ikm = Buffer.from(hkdfSync('sha256', shared, auth, info, 32));
    const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
    const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
    const data = body.subarray(21 + idlen);
    const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
    decipher.setAuthTag(data.subarray(-16));
    const plain = Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]);
    assert.equal(plain.at(-1), 2, '마지막 기록 표시');
    return {rs, idlen, text: plain.subarray(0, -1).toString()};
  };
  return {keys, decrypt};
}

test('the payload decrypts on the receiving device', () => {
  const browser = fakeBrowser();
  const body = encryptPayload(JSON.stringify({title: '하루', body: '다 됐어요'}), browser.keys);
  const {rs, idlen, text} = browser.decrypt(body);
  assert.equal(rs, 4096);
  assert.equal(idlen, 65);
  assert.deepEqual(JSON.parse(text), {title: '하루', body: '다 됐어요'});
  assert.notDeepEqual(encryptPayload('x', browser.keys).subarray(0, 16), encryptPayload('x', browser.keys).subarray(0, 16), '보낼 때마다 다른 소금');
});

test('the VAPID token is a valid ES256 JWT for the push service origin', () => {
  const jwk = generateVapidJwk();
  const {publicKey, privateKey} = vapidFromJwk(jwk);
  assert.equal(Buffer.from(publicKey, 'base64url').length, 65);
  const token = vapidToken({endpoint: 'https://web.push.apple.com/abc/def', subject: 'https://haru.example', privateKey, now: 1_000_000_000_000});
  const [head, claims, signature] = token.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), {typ: 'JWT', alg: 'ES256'});
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), {aud: 'https://web.push.apple.com', exp: 1_000_000_000 + 12 * 3600, sub: 'https://haru.example'});
  const {d, ...pub} = jwk;
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), {key: createPublicKey({key: pub, format: 'jwk'}), dsaEncoding: 'ieee-p1363'}, Buffer.from(signature, 'base64url')));
});

test('server keys are made once and kept', t => {
  const dir = mkdtempSync(join(tmpdir(), 'haru-push-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const file = join(dir, 'sub', 'push-keys.json');
  const first = loadVapidKeys(file);
  assert.equal(loadVapidKeys(file).publicKey, first.publicKey);
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).d);
  assert.ok(statSync(file).size > 0);
});

test('only browser push services are accepted as endpoints', () => {
  assert.ok(isPushEndpoint('https://web.push.apple.com/QGx'));
  assert.ok(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x'));
  assert.ok(!isPushEndpoint('http://web.push.apple.com/x'), 'https만');
  assert.ok(!isPushEndpoint('https://evil.example/push.apple.com'));
  assert.ok(!isPushEndpoint('https://127.0.0.1/x'));
  assert.ok(!isPushEndpoint('https://web.push.apple.com:8443/x'));
  assert.ok(!isPushEndpoint('nonsense'));
});

function setup(responder = () => 201) {
  const db = openDb(':memory:');
  const accounts = createAccountStore(db);
  const user = accounts.createAccount({email: 'a@example.com', name: '가', role: 'member', features: [], provider: 'google', subject: 'g1'});
  const sent = [];
  const fetchImpl = async (url, options) => { sent.push({url, options}); return new Response(null, {status: responder(url)}); };
  const logs = [];
  const push = createPush({db, env: {ALLOWED_HOSTS: 'haru.example'}, keys: vapidFromJwk(generateVapidJwk()), fetchImpl, log: {log: l => logs.push(l), error: l => logs.push(l)}});
  const route = (method, path) => push.routes.find(r => r.method === method && r.path === path).handle;
  return {db, user, sent, logs, push, route, account: user};
}

test('subscribe, notify every device, and drop devices the push service has forgotten', async () => {
  const phone = fakeBrowser();
  const laptop = fakeBrowser();
  const t = setup(url => (url.includes('gone') ? 410 : 201));
  const subscribe = t.route('POST', '/api/push/subscribe');
  assert.throws(() => subscribe({account: t.account, body: {subscription: {endpoint: 'https://evil.example/x', keys: phone.keys}}}), /받을 수 없어요/);
  assert.throws(() => subscribe({account: t.account, body: {subscription: {endpoint: 'https://web.push.apple.com/a', keys: {p256dh: 'abc', auth: 'x'}}}}), /올바르지 않아요/);
  subscribe({account: t.account, body: {subscription: {endpoint: 'https://web.push.apple.com/phone', keys: phone.keys}}, req: {headers: {'user-agent': 'iPhone'}}});
  subscribe({account: t.account, body: {subscription: {endpoint: 'https://fcm.googleapis.com/fcm/send/gone', keys: laptop.keys}}});
  subscribe({account: t.account, body: {subscription: {endpoint: 'https://web.push.apple.com/phone', keys: phone.keys}}}); // 같은 기기 다시
  assert.equal(t.route('GET', '/api/push/key')({account: t.account}).devices, 2);

  const count = await t.push.notifyUser(t.user.id, {title: '하루', body: '답이 왔어요', url: '/hunbis/?c=1', tag: '1'});
  assert.equal(count, 1);
  assert.equal(t.sent.length, 2);
  const toPhone = t.sent.find(s => s.url.endsWith('/phone'));
  assert.equal(toPhone.options.headers['Content-Encoding'], 'aes128gcm');
  assert.match(toPhone.options.headers.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
  // 아이폰에는 워커 없이 아이폰이 직접 띄우는 형식도 함께 (누르면 갈 곳은 전체 주소)
  assert.deepEqual(JSON.parse(phone.decrypt(toPhone.options.body).text), {title: '하루', body: '답이 왔어요', url: '/hunbis/?c=1', tag: '1', web_push: 8030,
    notification: {title: '하루', body: '답이 왔어요', navigate: 'https://haru.example/hunbis/?c=1', lang: 'ko', tag: '1'}});
  assert.deepEqual(JSON.parse(laptop.decrypt(t.sent.find(s => s.url.includes('gone')).options.body).text), {title: '하루', body: '답이 왔어요', url: '/hunbis/?c=1', tag: '1'}, '안드로이드·크롬은 그대로');
  assert.deepEqual(t.push.store.listFor(t.user.id).map(s => s.endpoint), ['https://web.push.apple.com/phone'], '410 기기는 지움');
  assert.ok(t.push.store.listFor(t.user.id)[0].lastSentAt);
  assert.ok(t.logs.every(line => !line.includes('/gone')), '로그에 구독 주소 전체를 남기지 않음');

  t.route('POST', '/api/push/unsubscribe')({account: t.account, body: {endpoint: 'https://web.push.apple.com/phone'}});
  await assert.rejects(t.route('POST', '/api/push/test')({account: t.account}), /기기가 없어요/);
});

test('the worker shows notices without fetching anything from Haru on Apple devices', () => {
  const show = userAgent => {
    const handlers = {};
    const shown = [];
    runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {self: {navigator: {userAgent}, addEventListener: (name, fn) => { handlers[name] = fn; }, registration: {showNotification: (title, options) => { shown.push({title, ...options}); }}}});
    handlers.push({data: {json: () => ({title: '출근', body: '버스', url: '/transit/', tag: 't'})}, waitUntil: () => {}});
    return shown[0];
  };
  const phone = show('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)');
  assert.deepEqual([phone.title, phone.body, phone.data.url, phone.icon, phone.badge], ['출근', '버스', '/transit/', undefined, undefined]);
  assert.equal(show('Mozilla/5.0 (Linux; Android 10; K)').icon, '/icons/icon-192.png');
});

test('removing an account removes its push subscriptions', () => {
  const t = setup();
  t.route('POST', '/api/push/subscribe')({account: t.account, body: {subscription: {endpoint: 'https://web.push.apple.com/x', keys: fakeBrowser().keys}}});
  t.push.store.removeUser(t.user.id);
  assert.equal(t.push.store.listFor(t.user.id).length, 0);
});
