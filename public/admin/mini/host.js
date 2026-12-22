// 미니앱을 가둬 돌리는 틀과 창구 (시제품). 규칙은 core/hunbis/mini.mjs 맨 위 참고.
// 미니앱은 이 창구로만 하루와 이야기합니다: load·save(자기 데이터), look(정해 둔 하루 자료 보기). 그 밖의 부름은 거절.
import {getJson, postJson} from '/api.js';
import {dateOfDay, dayLabel, spanDays, todayNum} from '/calendar/dates.js';

const CALLS_PER_MINUTE = 120; // 고장 난 미니앱이 서버를 쉬지 않고 부르지 않게

// 미니앱에 보여 줘도 되는 하루 자료. 꼭 필요한 것만 골라서 줌
const LOOKS = {
  async calendar() {
    const today = todayNum();
    const {events} = await getJson(`/api/calendar/events?from=${dateOfDay(today)}&to=${dateOfDay(today + 6)}`);
    return events.slice(0, 20).map(event => ({title: event.title, day: dayLabel(Math.max(spanDays(event)[0], today), {short: true})}));
  },
};

// 가둔 틀에서는 못 해서 하루가 대신 해 주는 폰 기능. 정식판에서는 앱이 쓸 기능을 적고 사용자가 허락한 것만 — 시제품은 '폰 시험' 앱만
const ASKS = {
  async vibrate() {
    if (!navigator.vibrate) throw new Error('이 폰의 웹앱은 진동을 지원하지 않아요.');
    if (!navigator.vibrate(200)) throw new Error('폰이 진동을 거절했어요.');
    return true;
  },
  async copy(text) { await navigator.clipboard.writeText(String(text).slice(0, 5000)); return true; },
  async share(text) {
    if (!navigator.share) throw new Error('이 폰에는 공유 창이 없어요.');
    await navigator.share({text: String(text).slice(0, 5000)});
    return true;
  },
  async saveFile({name, text} = {}) {
    const safe = String(name || '파일.txt').replace(/[\\/:*?"<>|]/g, '').slice(0, 60);
    const file = new File([String(text ?? '').slice(0, 200000)], safe, {type: 'text/plain'});
    if (navigator.canShare?.({files: [file]}) && /iPhone|iPad/.test(navigator.userAgent)) { await navigator.share({files: [file]}); return '공유 창'; }
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement('a'), {href: url, download: safe}).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return '내려받기';
  },
  async awake() {
    if (!navigator.wakeLock) throw new Error('이 폰은 화면 켜 두기를 지원하지 않아요.');
    const lock = await navigator.wakeLock.request('screen');
    setTimeout(() => lock.release().catch(() => {}), 3000);
    return true;
  },
  where: () => new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('이 폰은 위치를 지원하지 않아요.'));
    navigator.geolocation.getCurrentPosition(({coords}) => resolve({accuracy: Math.round(coords.accuracy)}), error => reject(new Error(error.code === 1 ? '위치를 허락하지 않았어요.' : '위치를 잡지 못했어요.')), {timeout: 15000, maximumAge: 60000}); // 시험이라 좌표는 넘기지 않음
  }),
};
const MAY_ASK = {device: Object.keys(ASKS)};

// 하루가 미니앱 자리에 대신 띄워 주는 바깥 화면. 미니앱은 번호와 자리만 넘기고, 주소는 여기서 만듦
const VIEWS = {
  youtube: {
    ok: id => /^[\w-]{11}$/.test(id),
    src: id => `https://www.youtube-nocookie.com/embed/${id}?playsinline=1&rel=0`,
    title: '유튜브 영상',
  },
};
const VIEWS_MAX = 6, HEIGHT_MAX = 20000;
const size = value => Math.min(Math.max(Math.round(Number(value) || 0), 0), HEIGHT_MAX);

export function openMini(place, app, {onLeave = () => {}} = {}) {
  const frame = document.createElement('iframe');
  frame.className = 'mini-frame';
  frame.title = '미니앱';
  frame.setAttribute('sandbox', 'allow-scripts allow-forms');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('allow', '');
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  frame.src = `/api/mini/lab/frame?${new URLSearchParams({app, theme})}`;

  const calls = {
    load: async () => (await getJson(`/api/mini/lab/data?${new URLSearchParams({app})}`)).value,
    save: async value => { await postJson('/api/mini/lab/data', {app, value}); return true; },
    look: async what => {
      if (!Object.hasOwn(LOOKS, String(what))) throw new Error('이 미니앱에 허락하지 않은 자료예요.');
      return LOOKS[what]();
    },
    ask: async ({what, arg} = {}) => {
      if (!(MAY_ASK[app] || []).includes(what)) throw new Error('이 미니앱에 허락하지 않은 기능이에요.');
      return ASKS[what](arg);
    },
  };
  // 바깥 화면을 얹는 미니앱은 틀을 내용 길이만큼 늘이고 스크롤은 하루 화면(place)이 함 → 재생기가 글과 어긋나지 않고 같이 움직임
  const layer = document.createElement('div');
  layer.className = 'mini-layer';
  layer.append(frame);
  let views = [];
  function put({items, height} = {}) {
    frame.style.height = `max(100%, ${size(height)}px)`;
    const wanted = (Array.isArray(items) ? items : []).filter(item => Object.hasOwn(VIEWS, String(item?.kind)) && VIEWS[item.kind].ok(String(item.id))).slice(0, VIEWS_MAX);
    const old = views;
    views = wanted.map(item => {
      const key = `${item.kind}:${item.id}`;
      const at = old.findIndex(view => view.key === key);
      const view = at >= 0 ? old.splice(at, 1)[0] : {key, node: makeView(item)}; // 자리만 바뀌면 재생 중인 것을 그대로 옮김
      Object.assign(view.node.style, {left: `${size(item.x)}px`, top: `${size(item.y)}px`, width: `${size(item.w)}px`, height: `${size(item.h)}px`});
      return view;
    });
    for (const view of old) view.node.remove();
  }
  function makeView({kind, id}) {
    const node = document.createElement('iframe');
    node.className = 'mini-view';
    node.title = VIEWS[kind].title;
    node.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox');
    node.setAttribute('allow', 'fullscreen; encrypted-media; picture-in-picture');
    node.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin'); // 유튜브는 어느 사이트인지 모르면 재생을 거절함
    node.src = VIEWS[kind].src(id);
    layer.append(node);
    return node;
  }

  let times = [];
  async function onMessage(event) {
    if (event.source !== frame.contentWindow || event.data?.haru !== 1) return; // 이 틀에서 온 말만
    const {id, call, arg} = event.data;
    if (call === 'place') { put(arg); return; }
    const answer = result => frame.contentWindow?.postMessage({haru: 1, id, ...result}, '*'); // 틀에는 출처가 없어 받는 곳을 적을 수 없음 (보낸 창에만 감)
    try {
      const now = Date.now();
      times = times.filter(at => now - at < 60000);
      if (times.length >= CALLS_PER_MINUTE) throw new Error('너무 자주 불렀어요. 잠시 후 다시 해 주세요.');
      times.push(now);
      if (!Object.hasOwn(calls, String(call))) throw new Error('할 수 없는 일이에요.');
      answer({ok: true, value: await calls[call](arg)});
    } catch (error) {
      answer({ok: false, error: error.message});
    }
  }
  // 틀이 바깥 주소로 나가려다 막히면 부모 화면에 알려 옴 → 틀은 빈 화면이 되므로 다시 엶
  function onViolation(event) {
    if (/^(frame-src|child-src|default-src)/.test(event.effectiveDirective || event.violatedDirective)) onLeave();
  }
  addEventListener('message', onMessage);
  document.addEventListener('securitypolicyviolation', onViolation);
  place.replaceChildren(layer);
  return {close() {
    removeEventListener('message', onMessage);
    document.removeEventListener('securitypolicyviolation', onViolation);
    layer.remove();
  }};
}
