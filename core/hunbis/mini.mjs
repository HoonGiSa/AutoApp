import {readFile} from 'node:fs/promises';
import {ApiError} from '../errors.mjs';
import {createSettingsStore} from '../settings-store.mjs';

// 미니앱 시제품 (2026-12-22, 관리자만): 하루가 만든 화면(HTML 한 파일, 스크립트 포함)을 가둬 돌릴 수 있는지 시험. 화면은 public/admin/mini/.
// 가두는 방법 — 두 겹, 어느 하나만 남아도 막히게:
//  ① 화면 쪽 iframe sandbox="allow-scripts allow-forms" ② 이 응답의 보안 정책(FRAME_POLICY, sandbox 포함 — 주소를 직접 열어도 같음)
//  → 출처가 없는(opaque) 문서라 하루의 쿠키·저장소·화면·API에 못 닿고, 인터넷 요청(fetch·그림·글꼴·웹소켓)도 막힘.
//  → 틀이 스스로 바깥 주소로 이동하는 것은 부모 화면의 정책(core/app.mjs PAGE_POLICY의 default-src 'self')이 막음.
// 남은 틈(2026-12-22 엣지에서 측정, 대조군 있음): 내용은 안 나가지만, 주소 이동·미리 연결(preconnect)·양식·틀 안의 틀은 **접속하려는 서버 이름**까지 바깥에 알려짐
//  → 서버 이름에 데이터를 조금씩 적어 보내는 길이 남음(브라우저 정책으로는 못 막음). 정식으로 만들 때: 미니앱을 만드는 일꾼에게 웹을 안 보여 주고(속을 글이 없게),
//    만든 코드에 바깥 주소·이동·preconnect·틀이 있으면 받지 않고, 앱마다 볼 수 있는 자료를 사용자가 허락하게 할 것.
// 하루와는 창구(public/admin/mini/host.js, postMessage)로만: 자기 데이터 읽기·쓰기, 정해 둔 하루 자료 보기.
// 틀 안에서 못 하는 폰 기능(위치·공유 창·화면 켜 두기·진동·파일 저장)은 haru.ask(이름, 값)로 부탁하면 하루 화면이 대신 함 (host.js ASKS, 앱마다 허락한 것만).
// 유튜브 같은 바깥 화면은 미니앱이 직접 못 띄우고(틀 안에 넣으면 같이 갇혀 재생도 안 됨) 하루 화면이 대신 얹음: 미니앱은 haru.video(칸, 영상 번호나 주소)로
//  영상 번호와 자리만 알려 줌 → host.js가 번호 모양을 확인하고 그 자리에 재생기를 놓음(그 화면에서만 frame-src 허락 — core/app.mjs PAGE_EXTRA).
//  틀이 유튜브 주소로 이동하는 것도 되지만 가는 곳이 유튜브뿐이라 내용을 빼낼 길이 안 됨. 새 사이트를 허락할 때도 '받는 쪽이 유튜브처럼 정해진 회사뿐인지'를 볼 것.
//   GET  /api/mini/lab/frame?app=&theme=   미니앱 HTML (창구 스크립트를 앞에 붙임)
//   GET  /api/mini/lab/data?app=           그 앱의 데이터 {value}
//   POST /api/mini/lab/data {app, value}   저장 (계정별, 앱마다 DATA_MAX까지)

export const LAB_APPS = {shop: '장보기 목록', video: '영상 모음', device: '폰 시험', check: '가둬졌는지 점검'};
export const LAB_KEY = 'haru-mini-lab-v1'; // user_settings (화면이 직접 쓰는 값이 아니라 USER_DATA_KEYS에는 없음)
export const DATA_MAX = 20 * 1024;
export const FRAME_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts allow-forms";

// 미니앱이 쓰는 창구: haru.load() · haru.save(값) · haru.look('calendar') → 모두 Promise. haru.video(칸, 영상) → 그 칸 자리에 유튜브 재생기(영상을 비우면 치움)
const BRIDGE = `<script>
(() => {
  let n = 0;
  const waiting = new Map();
  addEventListener('message', event => {
    if (event.source !== parent || event.data?.haru !== 1) return;
    const {id, ok, value, error} = event.data;
    const done = waiting.get(id);
    if (!done) return;
    waiting.delete(id);
    if (ok) done.resolve(value); else done.reject(new Error(error));
  });
  const call = (name, arg) => new Promise((resolve, reject) => { waiting.set(++n, {resolve, reject}); parent.postMessage({haru: 1, id: n, call: name, arg}, '*'); });
  // 화상통화 연결은 보안 정책이 막지 않아 미니앱 코드보다 먼저 없애 둠 (2026-12-22 측정)
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) if (name in window) Object.defineProperty(window, name, {value: undefined, writable: false, configurable: false});
  // 바깥 화면 자리: 칸의 자리와 화면 길이를 하루 화면에 알림. 바뀐 때만 보냄 (스크롤은 하루 쪽이 하므로 재생기가 같이 움직임)
  const places = new Map();
  let sent = '', due = false;
  const report = () => {
    due = false;
    const items = [];
    for (const [box, id] of places) {
      if (!box.isConnected) { places.delete(box); continue; }
      const r = box.getBoundingClientRect();
      if (r.width && r.height) items.push({kind: 'youtube', id, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height});
    }
    const arg = {items, height: Math.ceil(document.body.getBoundingClientRect().bottom + scrollY)};
    const now = JSON.stringify(arg);
    if (now !== sent) { sent = now; parent.postMessage({haru: 1, id: 0, call: 'place', arg}, '*'); }
  };
  const later = () => { if (!due) { due = true; requestAnimationFrame(report); } };
  let watching = false;
  const watch = () => {
    if (watching) return;
    watching = true;
    new ResizeObserver(later).observe(document.body);
    new MutationObserver(later).observe(document.body, {childList: true, subtree: true, attributes: true, characterData: true});
    addEventListener('resize', later);
  };
  const videoId = text => { text = String(text || '').trim(); return /^[\\w-]{11}$/.test(text) ? text : (/(?:youtu\\.be\\/|[?&]v=|\\/(?:shorts|embed|live)\\/)([\\w-]{11})(?![\\w-])/.exec(text) || [])[1] || null; };
  const video = (box, what) => { const id = videoId(what); if (id) places.set(box, id); else places.delete(box); watch(); later(); return id; };
  window.haru = Object.freeze({video, videoId, load: () => call('load'), save: value => call('save', value), look: what => call('look', what), ask: (what, arg) => call('ask', {what, arg})});
})();
</script>`;

const appOf = value => {
  if (!Object.hasOwn(LAB_APPS, String(value))) throw new ApiError(404, '그 미니앱을 찾지 못했어요.');
  return String(value);
};

export function createMiniLab({db, read = app => readFile(new URL(`./mini-lab/${app}.html`, import.meta.url), 'utf8')}) {
  const settings = createSettingsStore(db);
  const all = userId => { try { return JSON.parse(settings.list(userId)[LAB_KEY] || '{}'); } catch { return {}; } };
  const access = 'admin';

  const routes = [
    {method: 'GET', path: '/api/mini/lab/frame', access, ownResponse: true, handle: async ({url, res}) => {
      const app = appOf(url.searchParams.get('app'));
      const theme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
      const page = await read(app);
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-DNS-Prefetch-Control': 'off', 'Content-Security-Policy': FRAME_POLICY});
      res.end(`<!doctype html><html lang="ko" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${BRIDGE}</head>${page}</html>`);
    }},
    {method: 'GET', path: '/api/mini/lab/data', access, handle: ({url, account}) => ({value: all(account.id)[appOf(url.searchParams.get('app'))] ?? null})},
    {method: 'POST', path: '/api/mini/lab/data', access, handle: ({body, account}) => {
      const app = appOf(body?.app);
      const value = body?.value ?? null;
      if (JSON.stringify(value).length > DATA_MAX) throw new ApiError(413, '이 미니앱이 저장할 수 있는 양을 넘었어요.');
      settings.set(account.id, LAB_KEY, JSON.stringify({...all(account.id), [app]: value}));
      return {ok: true};
    }},
  ];
  return {routes: routes.map(route => ({...route, core: true}))};
}
