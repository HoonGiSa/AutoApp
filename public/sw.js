// 하루 서비스 워커: 앱이 꺼져 있거나 화면 밖일 때 서버가 보낸 알림(웹 푸시)을 띄웁니다.
// 화면 파일을 저장해 두는 일(오프라인)은 하지 않습니다 — fetch 처리기가 없어서 요청은 평소처럼 서버로 갑니다.
// 알림 내용: {title, body, url, tag} (core/push.mjs가 암호화해 보냄). iOS 18.4부터는 같은 글을 아이폰이 직접 띄우므로 여기를 안 거칠 수 있음

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {body: event.data?.text() || ''}; }
  // 아이콘은 하루 서버에서 받아 오므로 애플 기기에서는 넣지 않음: 아이폰은 어차피 앱 아이콘을 쓰고, 막 집을 나서 연결이 바뀌는 때면 그 요청이 멈춰 알림도 못 뜰 수 있음(2026-12-24)
  const apple = /iPhone|iPad|Macintosh/.test(self.navigator.userAgent);
  // 아이폰은 받은 푸시마다 알림을 꼭 띄워야 함 (안 띄우면 구독이 끊길 수 있음)
  event.waitUntil(self.registration.showNotification(data.title || '하루', {
    body: data.body || '',
    ...(apple ? {} : {icon: '/icons/icon-192.png', badge: '/icons/icon-192.png'}),
    tag: data.tag || undefined,
    renotify: Boolean(data.tag), // 같은 꼬리표로 바뀌는 알림도 다시 울림(안드로이드)
    data: {url: data.url || '/'},
  }));
});

// 알림을 누르면: 열린 하루 화면이 있으면 그 화면을 앞으로 가져와 그 주소로, 없으면 새로 열기
// 아이폰 홈 화면 앱은 열린 화면의 주소를 여기서 바꾸지 못할 때가 있어(다른 화면을 보던 채로 남음), 화면에도 '이 주소로 가라'고 알림(push.js가 받아서 이동)
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    // 갈 곳을 적어 둠: 아래 방법이 다 안 통하는 때(아이폰에서 자던 앱이 깨어나거나 첫 화면으로 열림)에도 화면이 읽고 이동(push.js followOpen)
    await caches.open('haru-open-v1').then(cache => cache.put('/__haru-open', new Response(JSON.stringify({url: target.href, at: Date.now()})))).catch(() => {});
    const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const open = windows.find(client => new URL(client.url).origin === target.origin);
    if (open) {
      // 화면에는 언제나 알림(워커가 아는 주소는 옛 주소일 수 있음 — 하루 화면은 대화를 바꿔도 주소가 그대로). 같은 곳인지는 화면이 판단
      open.postMessage({type: 'haru-open', url: target.href});
      await open.focus().catch(() => {});
      if (open.url !== target.href) await open.navigate(target.href).catch(() => {});
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});
