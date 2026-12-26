import {chartKit} from './mini-chart.mjs';
import {FONT_PATH} from './mini-fonts.mjs';

// 미니앱이 도는 틀: 보안 정책, 기본 모양(하루의 색·글자), 하루와 이야기하는 창구(window.haru). 규칙은 mini.mjs 맨 위.

export const FRAME_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts allow-forms";

// 하루 앱의 색(public/style.css와 같게 — 테스트가 검사). 미니앱은 이 이름만 쓰면 라이트·다크가 저절로 맞음
export const TOKENS = {
  bg: ['#fbf7f2', '#171412'], card: ['#ffffff', '#24201d'], fill: ['#f3ede6', '#322c28'], text: ['#2d2926', '#f5efe9'], 'text-2': ['#7a716a', '#b8aea6'], 'text-3': ['#b2a9a1', '#7f766f'],
  line: ['rgba(110, 85, 60, .14)', 'rgba(255, 235, 215, .12)'], accent: ['#c45f42', '#ffab90'], 'accent-soft': ['#ffe3d8', '#43281f'], 'on-accent': ['#ffffff', '#2a150e'], danger: ['#c8445f', '#ff9cb0'],
  'peach-soft': ['#ffe2d6', '#43281f'], 'peach-ink': ['#b9532f', '#ffb59c'], 'mint-soft': ['#d9f2e6', '#1d3a2e'], 'mint-ink': ['#2b7a57', '#9fe0c1'],
  'sky-soft': ['#dceafc', '#1e2d42'], 'sky-ink': ['#34679f', '#a9cbf5'], 'lavender-soft': ['#e9e2fa', '#2c2545'], 'lavender-ink': ['#6a51ad', '#c8b9f6'],
  'butter-soft': ['#fdf0c6', '#3a3120'], 'butter-ink': ['#85650c', '#f2d88a'], 'rose-soft': ['#fde1e8', '#42232f'], 'rose-ink': ['#b03d5d', '#f6adc0'],
};
const vars = side => Object.entries(TOKENS).map(([name, pair]) => `--${name}:${pair[side]}`).join(';');

// 기본 모양은 @layer 안에 둠 → 앱이 쓴 CSS가 언제나 이김 (앱마다 어울리는 모양을 따로 정함, 사용자 결정 2026-12-23)
const BASE_STYLE = `<style>
@layer haru{
:root{color-scheme:light;${vars(0)};--main:var(--mint-ink);--main-soft:var(--mint-soft)}
:root[data-theme=dark]{color-scheme:dark;${vars(1)}}
${['peach', 'mint', 'sky', 'lavender', 'butter', 'rose'].map(hue => `:root[data-hue=${hue}]{--main:var(--${hue}-ink);--main-soft:var(--${hue}-soft)}`).join('')}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent}
body{min-height:100vh;margin:0;padding:16px 16px 32px;background:var(--bg);color:var(--text);font:16px/1.5 -apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',system-ui,sans-serif;overflow-wrap:anywhere}
h1{margin:0 0 12px;font-size:22px;line-height:1.3}h2{margin:20px 0 10px;font-size:17px}h3{margin:14px 0 6px;font-size:16px}p{margin:0 0 10px}
.card{padding:16px;margin:0 0 12px;border-radius:18px;background:var(--card)}
button{min-height:44px;padding:10px 16px;border:0;border-radius:12px;background:var(--main);color:var(--bg);font:inherit;font-weight:700;cursor:pointer;touch-action:manipulation}
button.secondary{background:var(--fill);color:var(--text)}button.danger{background:none;color:var(--danger)}button:disabled{opacity:.45}
input,select,textarea{width:100%;min-height:44px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--text);font:inherit}
input[type=checkbox],input[type=radio]{width:22px;height:22px;min-height:0;padding:0;accent-color:var(--main)}input[type=range]{padding:0;border:0;background:none;accent-color:var(--main)}input[type=color]{padding:4px}
.row{display:flex;align-items:center;gap:10px}.row>.grow{flex:1;min-width:0}.muted{color:var(--text-2);font-size:14px}
table{width:100%;border-collapse:collapse}th,td{padding:8px 6px;border-bottom:1px solid var(--line);text-align:left}
img,video,canvas,svg{max-width:100%}
}
</style>`;

// 미니앱이 쓰는 창구. 미니앱 코드보다 먼저 돌고, 얼려 두어 미니앱이 바꾸지 못함
const BRIDGE = `<script>
(() => {
  let n = 0, stamp = 0; // stamp: 앱이 마지막으로 받아 간 바깥 변경 (하루 화면이 저장을 합칠 때 씀)
  const waiting = new Map(), changed = new Set(), mapEvents = new Map();
  const post = message => parent.postMessage({haru: 1, ...message}, '*');
  addEventListener('message', event => {
    if (event.source !== parent || event.data?.haru !== 1 || event.data.call) return;
    if (event.data.map) { const on = mapEvents.get(event.data.map); if (event.data.pin !== undefined) on?.onPin?.(event.data.pin); else if (event.data.tap) on?.onTap?.(event.data.tap); return; }
    const {id, ok, value, error, change} = event.data;
    if (change) { if (changed.size) { stamp = change; for (const fn of changed) fn(value); } return; }
    const done = waiting.get(id);
    if (!done) return;
    waiting.delete(id);
    if (ok) done.resolve(value); else done.reject(new Error(error));
  });
  const call = (name, arg) => new Promise((resolve, reject) => { waiting.set(++n, {resolve, reject}); post({id: n, call: name, arg}); });
  // 앱이 잡지 못한 오류는 하루 화면에 알림 (고쳐 달라고 할 수 있게)
  const fail = text => post({id: 0, call: 'broken', arg: String(text).slice(0, 300)});
  addEventListener('error', event => fail(event.message));
  addEventListener('unhandledrejection', event => fail(event.reason?.message || event.reason));
  // 앱 바탕색을 알려 하루의 위쪽 막대가 따라가게 함
  let tint = '';
  const color = () => {
    const now = [document.body, document.documentElement].map(node => node && getComputedStyle(node).backgroundColor).find(value => value && !/^(transparent|rgba\\(.*, 0\\))$/.test(value)) || '';
    if (now && now !== tint) { tint = now; post({id: 0, call: 'tint', arg: now}); }
  };
  addEventListener('load', () => { color(); setTimeout(color, 700); new MutationObserver(() => requestAnimationFrame(color)).observe(document.documentElement, {attributes: true, subtree: false}); new MutationObserver(() => requestAnimationFrame(color)).observe(document.body, {attributes: true}); });
  // 화상통화 연결은 보안 정책이 막지 않아 미니앱 코드보다 먼저 없애 둠 (2026-12-22 측정)
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) if (name in window) Object.defineProperty(window, name, {value: undefined, writable: false, configurable: false});

  // 유튜브 자리: 칸의 자리와 화면 길이를 하루 화면에 알리면 하루가 그 위에 재생기를 얹음 (스크롤은 하루 쪽이 함)
  const places = new Map();
  let sent = '', due = false, watching = false;
  const report = () => {
    due = false;
    const items = [];
    for (const [box, id, kind = maps.has(box) ? 'map' : 'youtube'] of places) {
      if (!box.isConnected) { places.delete(box); continue; }
      const r = box.getBoundingClientRect();
      if (r.width && r.height) items.push({kind, id, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height});
    }
    const arg = {items, height: Math.ceil(document.body.getBoundingClientRect().bottom + scrollY)};
    const now = JSON.stringify(arg);
    if (now !== sent) { sent = now; post({id: 0, call: 'place', arg}); }
  };
  const later = () => { if (!due) { due = true; requestAnimationFrame(report); } };
  const watch = () => {
    if (watching) return;
    watching = true;
    new ResizeObserver(later).observe(document.body);
    new MutationObserver(later).observe(document.body, {childList: true, subtree: true, attributes: true, characterData: true});
    addEventListener('resize', later);
  };
  const videoId = text => { text = String(text || '').trim(); return /^[\\w-]{11}$/.test(text) ? text : (/(?:youtu\\.be\\/|[?&]v=|\\/(?:shorts|embed|live)\\/)([\\w-]{11})(?![\\w-])/.exec(text) || [])[1] || null; };
  // 지도: 자리는 유튜브와 같게 알리고, 핀·길은 따로 넘김. 같은 칸에 다시 부르면 바뀐 것만 다시 그림
  const maps = new Map();
  const map = (box, {pins = [], center, zoom, path, me, onPin, onTap} = {}) => {
    if (!maps.has(box)) maps.set(box, 'm' + (maps.size + 1));
    const key = maps.get(box);
    mapEvents.set(key, {onPin, onTap});
    post({id: 0, call: 'map', arg: {key, set: JSON.parse(JSON.stringify({pins, center, zoom, path, me, tap: Boolean(onTap)}))}});
    places.set(box, key); watch(); later();
  };
  const video = (box, what) => { const id = videoId(what); if (id) places.set(box, id); else places.delete(box); watch(); later(); return id; };

  // 소리: 아이폰에서 웹 오디오가 안 들려서(2026-12-23 시험) 소리 파일을 만들어 틂. 이름 또는 [[높이Hz, 길이ms], …] (높이 0은 쉼)
  const TUNES = {tap: [[660, 50]], good: [[659, 90], [988, 160]], bad: [[220, 120], [165, 220]], win: [[523, 110], [659, 110], [784, 110], [1047, 260]], tick: [[1200, 25]]};
  const made = new Map(), players = [];
  let turn = 0;
  const sound = tune => {
    const notes = (Array.isArray(tune) ? tune : TUNES[tune] || TUNES.tap).slice(0, 64).map(([hz, ms]) => [Math.min(Math.max(+hz || 0, 0), 4000), Math.min(Math.max(+ms || 0, 10), 2000)]);
    const key = JSON.stringify(notes);
    if (!made.has(key)) {
      const rate = 16000, counts = notes.map(([, ms]) => Math.round(rate * ms / 1000)), total = counts.reduce((a, b) => a + b, 0);
      const view = new DataView(new ArrayBuffer(44 + total * 2)), text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
      text(0, 'RIFF'); view.setUint32(4, 36 + total * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, total * 2, true);
      let at = 44;
      notes.forEach(([hz], k) => { for (let i = 0; i < counts[k]; i++, at += 2) view.setInt16(at, hz ? Math.sin(i * 2 * Math.PI * hz / rate) * 9000 * Math.min(1, i / 60, (counts[k] - i) / (counts[k] * 0.6)) : 0, true); });
      made.set(key, URL.createObjectURL(new Blob([view], {type: 'audio/wav'})));
    }
    // 재생기 셋을 돌려 씀: 아이폰은 한 번 눌러서 소리를 낸 재생기라야 나중에 저절로 울리는 소리(타이머 끝)도 낼 수 있음
    const player = players[turn = (turn + 1) % 3] ||= new Audio();
    player.src = made.get(key);
    return player.play().then(() => true, () => false);
  };
  const id = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(36).padStart(2, '0')).join('').slice(0, 12);
  // 날짜 계산은 여기서 (만드는 비서가 직접 짜다 요일을 틀림 2026-12-23). 한국 시간, 날짜는 'YYYY-MM-DD', 요일은 0(일)~6(토)
  const ms = date => Date.parse(date + 'T00:00:00Z');
  const weekday = date => new Date(ms(date)).getUTCDay();
  const today = () => { const at = new Date(Date.now() + 9 * 3600000).toISOString(), date = at.slice(0, 10); return {date, time: at.slice(11, 16), weekday: weekday(date), weekdayName: '일월화수목금토'[weekday(date)]}; };
  const addDays = (date, days) => new Date(ms(date) + days * 86400000).toISOString().slice(0, 10);
  const daysBetween = (from, to) => Math.round((ms(to) - ms(from)) / 86400000);
  // 몇 분 뒤가 한국 시간으로 언제인지 (haru.alarms에 넣을 때). 분 단위라 올림
  const after = minutes => { const at = new Date(Math.ceil((Date.now() + minutes * 60000) / 60000) * 60000 + 9 * 3600000).toISOString(); return {date: at.slice(0, 10), time: at.slice(11, 16)}; };
  // 사진 줄이기: 고른 파일(File)이나 data: 주소 → 작은 JPEG의 data: 주소. 긴 쪽 max(px)
  const shrink = async (file, {max = 1600, quality = .82} = {}) => {
    const url = typeof file === 'string' ? file : URL.createObjectURL(file);
    try {
      const image = new Image();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('읽을 수 없는 사진이에요. 다른 사진으로 해 주세요.')); image.src = url; });
      const scale = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const pen = canvas.getContext('2d'); pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height); pen.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', quality);
    } finally { if (typeof file !== 'string') URL.revokeObjectURL(url); }
  };
  // 사진을 고르거나 찍고 돌아온 것도 '사용자가 방금 한 일'로 봄 (고르는 동안 누른 지 오래된 것으로 바뀜). 한 번 고르면 AI 한 번
  let picked = 0;
  addEventListener('change', event => { if (event.isTrusted && event.target?.type === 'file' && event.target.files?.length) picked = Date.now(); }, true);
  const ai = async (text, {like, photos} = {}) => {
    const tapped = navigator.userActivation?.isActive !== false || Date.now() - picked < 60000;
    picked = 0;
    const small = photos === undefined || photos === null ? undefined : await Promise.all([photos].flat().map(photo => shrink(photo)));
    return call('ai', {text, like, photos: small, tapped});
  };
  // 두 곳 사이의 거리(m). 자리는 {lat, lng}
  const distance = (a, b) => {
    const rad = Math.PI / 180, dy = (b.lat - a.lat) * rad, dx = (b.lng - a.lng) * rad;
    return Math.round(12742000 * Math.asin(Math.sqrt(Math.sin(dy / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dx / 2) ** 2)));
  };
  const alarms = Object.freeze({set: (items, options) => call('alarms', {items, everyone: options?.everyone === true}), get: options => call('alarms', {everyone: options?.everyone === true})});
  const {chart} = (${chartKit})();
  window.haru = Object.freeze({
    chart,
    today, weekday, addDays, daysBetween, after, alarms,
    ai, shrink,
    weather: options => call('source', {what: 'weather', args: options || {}}), events: options => call('source', {what: 'events', args: options || {}}), trips: () => call('source', {what: 'trips', args: {}}), arrivals: trip => call('source', {what: 'arrivals', args: {trip}}),
    load: () => call('load'), save: value => call('save', {value, stamp}), me: () => call('me'), people: () => call('people'), onChange: fn => { changed.add(fn); return () => changed.delete(fn); }, id,
    copy: text => call('copy', String(text)), share: text => call('share', String(text)), saveFile: (name, content) => call('saveFile', {name, content}),
    open: url => call('open', String(url)), vibrate: ms => call('vibrate', ms), awake: on => call('awake', on !== false),
    sound, video, videoId, map, places: (query, options) => call('places', {query, near: options?.near}),
    here: () => call('here'), addressAt: spot => call('addressAt', {lat: spot?.lat, lng: spot?.lng}), distance,
  });
})();
</script>`;

const HUES = ['peach', 'mint', 'sky', 'lavender', 'butter', 'rose'];
// html: 만들어 둔 앱(<style>·<body>·<script>). head: 시험할 때 덧붙일 것(mini-try.mjs)
export function framePage(html, {theme = 'light', hue = 'mint', head = ''} = {}) {
  return `<!doctype html><html lang="ko" data-theme="${theme === 'dark' ? 'dark' : 'light'}" data-hue="${HUES.includes(hue) ? hue : 'mint'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}${BASE_STYLE}${BRIDGE}</head>${html}</html>`;
}
// host: 폰이 연 하루 주소 — 글씨체 파일(mini-fonts.mjs)만 그 주소에서 받게 허락. 그 밖에는 하루 주소도 못 부름
export const framePolicy = (host = '') => (/^[\w.:[\]-]+$/.test(host) ? FRAME_POLICY.replace('font-src data:', `font-src data: http://${host}${FONT_PATH} https://${host}${FONT_PATH}`) : FRAME_POLICY);
export const frameHeaders = host => ({
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-DNS-Prefetch-Control': 'off', 'Content-Security-Policy': framePolicy(host),
});
