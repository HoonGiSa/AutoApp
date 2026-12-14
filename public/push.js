// 이 기기의 백그라운드 알림(웹 푸시) 켜기·끄기. 서버 쪽은 core/push.mjs.
// 아이폰은 Safari에서 '홈 화면에 추가'한 하루 앱(iOS 16.4 이상)에서만 됩니다.
// 켜기(enablePush)는 알림 권한을 묻기 때문에 꼭 사용자가 누른 버튼·스위치 안에서 불러야 해요.
import {getJson, postJson} from '/api.js';

// 알림을 눌렀을 때 서비스 워커가 보낸 '이 주소로 가라'를 받아 이동 (sw.js notificationclick — 워커가 직접 못 옮기는 기기용)
let listening = false;
function listenOpen() {
  if (listening) return;
  listening = true;
  navigator.serviceWorker.addEventListener('message', event => {
    const {type, url} = event.data || {};
    if (type !== 'haru-open' || typeof url !== 'string') return;
    const target = new URL(url, location.origin);
    if (target.origin !== location.origin) return;
    forgetOpen();
    if (target.href !== location.href) location.assign(target.href);
  });
  // 워커의 말이 안 닿는 때(아이폰: 뒤에서 자던 앱이 깨어날 때, 앱이 꺼져 있다가 첫 화면으로 열릴 때)를 위해
  // 워커가 적어 둔 '갈 곳'(sw.js OPEN_NOTE)을 화면을 열 때·앱으로 돌아올 때 읽어서 이동
  followOpen(true);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') followOpen(false); });
  window.addEventListener('pageshow', event => { if (event.persisted) followOpen(false); });
}

const OPEN_CACHE = 'haru-open-v1';
const OPEN_NOTE = '/__haru-open';
const OPEN_FRESH_MS = 30 * 1000; // 알림을 누른 지 이만큼 안쪽일 때만 따라감 (오래된 쪽지는 버림)
const forgetOpen = () => window.caches?.open(OPEN_CACHE).then(cache => cache.delete(OPEN_NOTE)).catch(() => {});

// loading: 화면을 막 연 참인지 — 그때는 '처음 열린 주소'와 비교(하루 화면은 열자마자 주소의 ?c= 를 지워서, 지금 주소와 비교하면 한 번 더 열게 됨)
async function followOpen(loading) {
  try {
    if (!window.caches) return;
    const cache = await caches.open(OPEN_CACHE);
    const note = await cache.match(OPEN_NOTE);
    if (!note) return;
    await cache.delete(OPEN_NOTE);
    const {url, at} = await note.json();
    if (typeof url !== 'string' || !(Date.now() - at < OPEN_FRESH_MS)) return;
    const target = new URL(url, location.origin);
    if (target.origin !== location.origin) return;
    const opened = loading ? performance.getEntriesByType?.('navigation')[0]?.name : '';
    if (target.href !== location.href && target.href !== opened) location.assign(target.href);
  } catch { /* 쪽지를 못 읽으면 지금 화면 그대로 */ }
}

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// 아이폰·아이패드인데 홈 화면 앱이 아니라 Safari 탭에서 연 경우
export const needsHomeScreen = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone
  && !matchMedia('(display-mode: standalone)').matches;

export function registerWorker() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  listenOpen();
  return navigator.serviceWorker.register('/sw.js').catch(() => null);
}

async function currentSubscription() {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return registration ? registration.pushManager.getSubscription() : null;
}

// 'unsupported' | 'home-screen' | 'denied' | 'on' | 'off'
export async function pushState() {
  if (!pushSupported()) return needsHomeScreen() ? 'home-screen' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return Notification.permission === 'granted' && await currentSubscription() ? 'on' : 'off';
}

const keyBytes = base64url => {
  const raw = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, ch => ch.charCodeAt(0));
};

// 권한을 묻고 구독해서 서버에 저장. 실패하면 사람이 읽을 문구로 Error를 던짐.
export async function enablePush() {
  if (!pushSupported()) throw new Error(needsHomeScreen() ? 'Safari 공유 버튼에서 ‘홈 화면에 추가’한 하루 앱에서 켜 주세요.' : '이 브라우저는 백그라운드 알림을 지원하지 않아요.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error(permission === 'denied' ? '알림이 차단돼 있어요. 기기 설정에서 하루 알림을 허용해 주세요.' : '알림이 허용되지 않았어요.');
  const registration = (await registerWorker()) && await navigator.serviceWorker.ready;
  if (!registration) throw new Error('알림 준비를 하지 못했어요. 잠시 후 다시 시도하세요.');
  const {key} = await getJson('/api/push/key');
  let subscription = await registration.pushManager.getSubscription();
  // 서버 키가 바뀌었으면 다시 구독
  const current = subscription?.options?.applicationServerKey;
  if (subscription && current && btoa(String.fromCharCode(...new Uint8Array(current))) !== btoa(String.fromCharCode(...keyBytes(key)))) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ||= await registration.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: keyBytes(key)});
  await postJson('/api/push/subscribe', {subscription: subscription.toJSON()});
}

export async function disablePush() {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await postJson('/api/push/unsubscribe', {endpoint: subscription.endpoint}).catch(() => {});
  await subscription.unsubscribe();
}

export const sendTestPush = () => postJson('/api/push/test');

// 화면을 열 때마다(shell.js): 서비스 워커 등록 + 알림을 켜 둔 기기면 구독을 서버에 다시 저장
// (기기를 다른 계정으로 쓰게 됐거나 서버에서 구독이 지워진 경우를 맞춤). 조용히 실패.
export async function refreshPush() {
  await registerWorker();
  if (!pushSupported() || Notification.permission !== 'granted') return;
  const subscription = await currentSubscription().catch(() => null);
  if (!subscription) return;
  fetch('/api/push/subscribe', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({subscription: subscription.toJSON()})}).catch(() => {});
}
