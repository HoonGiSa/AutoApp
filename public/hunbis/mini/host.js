// 미니앱을 가둬 돌리는 틀과 창구. 규칙은 core/hunbis/mini.mjs 맨 위, 미니앱 쪽 창구(window.haru)는 core/hunbis/mini-frame.mjs.
// 미니앱은 이 창구로만 하루와 이야기합니다. 여기 없는 부름은 거절.
import {getJson, postJson} from '/api.js';
import {leaks, leaksSpot, wordsOf} from '/hunbis/mini/leaks.js';
import {createSync} from '/hunbis/mini/sync.js';

const CALLS_PER_MINUTE = 240; // 고장 난 미니앱이 서버를 쉬지 않고 부르지 않게
const LOOK_MS = 4000;         // 하루나 다른 화면이 내용을 바꿨는지 보는 간격
const VIEWS_MAX = 6;
const HEIGHT_MAX = 20000;

// 하루가 미니앱 자리에 대신 띄워 주는 바깥 화면. 미니앱은 번호와 자리만 넘기고, 주소는 여기서 만듦
const VIEWS = {
  map: {ok: id => /^m\d{1,3}$/.test(id)},
  youtube: {ok: id => /^[\w-]{11}$/.test(id), src: id => `https://www.youtube-nocookie.com/embed/${id}?playsinline=1&rel=0`, title: '유튜브 영상'},
};
const size = value => Math.min(Math.max(Math.round(Number(value) || 0), 0), HEIGHT_MAX);
const isApple = () => /iPhone|iPad/.test(navigator.userAgent);
const closedOk = error => { if (error.name !== 'AbortError') throw error; }; // 공유 창을 그냥 닫은 것은 오류가 아님

// 가둔 틀에서는 못 하거나 폰마다 달라서 하루가 대신 해 주는 폰 기능 (2026-12-23 아이폰·갤럭시에서 시험)
let lock = null;
const PHONE = {
  async copy(text) { await navigator.clipboard.writeText(String(text).slice(0, 100000)); return true; },
  async share(text) {
    if (!navigator.share) throw new Error('이 기기에는 공유 창이 없어요.');
    await navigator.share({text: String(text).slice(0, 5000)}).catch(closedOk);
    return true;
  },
  async saveFile({name, content} = {}) {
    const safe = String(name || '').replace(/[\\/:*?"<>|]/g, '').slice(0, 60) || '파일.txt';
    const text = String(content ?? '');
    const csv = /\.csv$/i.test(safe);
    const data = /^data:([\w./+-]*)(?:;[\w=-]+)*;base64,/.exec(text);
    const file = data
      ? new File([Uint8Array.from(atob(text.slice(data[0].length)), ch => ch.charCodeAt(0))], safe, {type: data[1] || 'application/octet-stream'})
      : new File([csv ? '﻿' : '', text], safe, {type: csv ? 'text/csv' : 'text/plain'}); // 앞의 표시는 엑셀이 한글을 읽게
    if (isApple() && navigator.canShare?.({files: [file]})) { await navigator.share({files: [file]}).catch(closedOk); return true; }
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement('a'), {href: url, download: safe}).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return true;
  },
  async vibrate(ms) { return Boolean(navigator.vibrate?.(Math.min(Math.max(Number(ms) || 100, 10), 1000))); },
  async awake(on) {
    await lock?.release().catch(() => {});
    lock = on && navigator.wakeLock ? await navigator.wakeLock.request('screen').catch(() => null) : null;
    return Boolean(lock);
  },
};

// options: onAi(남은 횟수, 다 썼다는 글) AI를 썼거나 한도에 걸림, onAllow(기능) 하루 자료를 봐도 되는지 묻기 → true·false, onLeak('share'·'share-here') 같이 쓰는 앱에 내 일정·내 위치를 적어도 되는지 → true·false, share() 같이 쓰는 사람들 {me, people}, onSeen(rev) 여기까지 봤음, onGone(글) 이제 볼 수 없는 앱, onTint(색) 앱의 바탕색(위쪽 막대가 따라감), onBroken(글) 앱이 잡지 못한 오류, onLeave() 바깥으로 나가려다 막힘, onEdited() 앱 화면 자체가 바뀜, onError(글) 저장 실패, onNoPush(상태) 알림을 걸었는데 이 사람에게는 안 울림, openLink(주소) 링크 열기, mapAt() 지도 화면을 띄울 하루의 다른 주소
export function openMini(place, id, {onTint = () => {}, onSeen = () => {}, onGone = () => {}, share = () => null, onBroken = () => {}, onLeave = () => {}, onEdited = () => {}, onError = () => {}, onNoPush = () => {}, onAllow = async () => false, onLeak = async () => false, onAi = () => {}, openLink = () => false, mapAt = () => null} = {}) {
  const query = extra => new URLSearchParams({id, ...extra});
  const frame = document.createElement('iframe');
  frame.className = 'mini-frame';
  frame.title = '미니앱';
  frame.setAttribute('sandbox', 'allow-scripts allow-forms');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('allow', '');
  frame.src = `/api/mini/frame?${query({theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'})}`;
  const tell = message => frame.contentWindow?.postMessage({haru: 1, ...message}, '*'); // 틀에는 출처가 없어 받는 곳을 적을 수 없음 (이 틀의 창에만 감)

  const sync = createSync({
    read: rev => getJson(`/api/mini/data?${query(rev ? {rev} : {})}`),
    write: body => postJson('/api/mini/data', {id, ...body}),
    tell, onEdited, onSeen, onGone,
  });
  const lookAgain = () => { if (!document.hidden) sync.check(); };
  const timer = setInterval(lookAgain, LOOK_MS);
  document.addEventListener('visibilitychange', lookAgain);

  // 유튜브: 틀을 내용 길이만큼 늘이고 스크롤은 하루 화면(place)이 함 → 재생기가 글과 같이 움직임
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
  // 지도: 하루의 다른 주소에 있는 지도 화면(카카오맵만 있음)을 얹고 핀을 넘김 (core/hunbis/mini-map.mjs)
  const maps = new Map(); // key → {set, frame, ready}
  function setMap({key, set} = {}) {
    if (!/^m\d{1,3}$/.test(key) || typeof set !== 'object') return;
    const one = maps.get(key) || {};
    maps.set(key, Object.assign(one, {set}));
    if (one.ready) one.frame.contentWindow?.postMessage({haruMap: 1, set}, mapAt());
  }
  function onMap(event) {
    const [key, one] = [...maps].find(([, item]) => item.frame && item.frame.contentWindow === event.source) || [];
    if (!key || event.origin !== mapAt() || event.data?.haruMap !== 1) return false;
    const {ready, pin, tap} = event.data;
    if (ready) { one.ready = true; one.frame.contentWindow.postMessage({haruMap: 1, set: one.set}, mapAt()); }
    else if (typeof pin === 'string') tell({map: key, pin: pin.slice(0, 100)});
    else if (Number.isFinite(tap?.lat) && Number.isFinite(tap?.lng)) tell({map: key, tap: {lat: tap.lat, lng: tap.lng}});
    return true;
  }
  function makeMap(key) {
    if (!mapAt()) return Object.assign(document.createElement('p'), {className: 'mini-view mini-nomap', textContent: '이 주소에서는 지도를 볼 수 없어요. 평소 쓰는 하루 앱에서 열어 주세요.'});
    const node = document.createElement('iframe');
    node.className = 'mini-view';
    node.title = '지도';
    node.setAttribute('sandbox', 'allow-scripts allow-same-origin'); // 다른 주소라 이 화면에는 못 닿음
    node.setAttribute('allow', '');
    node.src = `${mapAt()}/api/mini/map`;
    maps.set(key, {...maps.get(key), frame: node, ready: false});
    return node;
  }
  function makeView({kind, id: what}) {
    if (kind === 'map') { const node = makeMap(what); layer.append(node); return node; }
    const node = document.createElement('iframe');
    node.className = 'mini-view';
    node.title = VIEWS[kind].title;
    node.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox');
    node.setAttribute('allow', 'fullscreen; encrypted-media; picture-in-picture');
    node.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin'); // 유튜브는 어느 사이트인지 모르면 재생을 거절함
    node.src = VIEWS[kind].src(what);
    layer.append(node);
    return node;
  }

  // 하루 자료: 처음이면 허락을 물음(같은 것을 한꺼번에 여러 번 불러도 한 번만)
  const given = new Set(); // 이 앱에 건넨 내 일정·길의 말
  const asking = new Map();
  let last = null;         // 앱이 마지막으로 받았거나 저장한 내용
  const spots = [];        // 이 앱에 건넨 내 위치
  const shareOk = new Set();
  async function source({what, args} = {}) {
    const get = () => postJson('/api/mini/source', {id, what, args});
    let got = await get();
    if (got.ask) {
      if (!asking.has(got.ask)) asking.set(got.ask, onAllow(got.ask).finally(() => asking.delete(got.ask)));
      if (!await asking.get(got.ask)) throw new Error('이 앱이 보는 것을 허락하지 않았어요. 위쪽 ⋯ 메뉴에서 바꿀 수 있어요.');
      got = await get();
    }
    if (got.denied) throw new Error(`이 앱에는 ${got.denied} 보기를 허락하지 않았어요. 위쪽 ⋯ 메뉴에서 바꿀 수 있어요.`);
    for (const word of wordsOf(what, got.value)) given.add(word);
    return got.value;
  }
  // 앱 안의 AI: 사용자가 누른 바로 뒤에만. 쓸 때마다 남은 횟수를 화면에 알림
  async function ai({text, like, photos, tapped} = {}) {
    if (!tapped && !navigator.userActivation?.isActive) throw new Error('단추를 눌렀을 때만 AI에게 부탁할 수 있어요. 다시 눌러 주세요.');
    try {
      const got = await postJson('/api/mini/ai', {id, text, like, ...(photos ? {photos} : {})});
      onAi(got.ai);
      return got.value;
    } catch (error) {
      if (error.status === 429) getJson(`/api/mini/ai?${query()}`).then(({ai: left}) => { if (left.full) onAi(left, error.message); }).catch(() => {});
      throw error;
    }
  }
  async function guard(value) {
    if ((share()?.people?.length || 1) < 2) return;
    for (const [what, found, name] of [['share', () => leaks(given, last, value), '내 일정이'], ['share-here', () => leaksSpot(spots, last, value), '내 위치가']]) {
      if (shareOk.has(what) || !found()) continue;
      if (!await onLeak(what)) throw new Error(`${name} 들어 있어 저장하지 않았어요.`);
      shareOk.add(what);
    }
  }
  // 지금 내 위치: 허락을 확인한 뒤 폰에서 바로 앱에 건넴 (하루 서버로는 안 보냄)
  async function here() {
    if (!navigator.geolocation) throw new Error('이 기기에서는 위치를 알 수 없어요.');
    await source({what: 'here'});
    const {coords} = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, error => reject(new Error(error.code === 1 ? '휴대폰에서 하루의 위치 사용이 꺼져 있어요. 휴대폰 설정에서 하루(또는 브라우저)의 위치 권한을 켜 주세요.' : '지금 위치를 잡지 못했어요. 잠시 후 다시 해 주세요.')), {enableHighAccuracy: true, timeout: 15000, maximumAge: 15000}));
    const spot = {lat: coords.latitude, lng: coords.longitude, accuracy: Math.round(coords.accuracy)};
    if (spots.length < 50) spots.push(spot);
    return spot;
  }

  const calls = {
    ...PHONE,
    source, ai, here,
    addressAt: async ({lat, lng} = {}) => (await postJson('/api/mini/address', {id, lat, lng})).found,
    places: async ({query, near} = {}) => (await postJson('/api/mini/places', {id, query, near})).places,
    load: async () => { last = await sync.load(); return last; },
    people: async () => share()?.people || [],
    me: async () => { const now = share(); return now?.people?.find(one => one.id === now.me) || null; },
    alarms: async ({items, everyone} = {}) => {
      if (items === undefined) return getJson(`/api/mini/alarms?${query(everyone ? {everyone: 1} : {})}`);
      if (everyone) await guard(items);
      const result = await postJson('/api/mini/alarms', {id, items, everyone: everyone === true});
      if (result.count && !result.on) onNoPush(result);
      return result;
    },
    save: arg => guard(arg?.value).then(() => sync.save(arg)).then(done => { last = arg.value; return done; }).catch(error => { onError(error.message); throw error; }),
    open: async url => {
      let link = null;
      try { link = new URL(String(url)); } catch { /* 아래에서 거절 */ }
      if (!link || !/^https?:$/.test(link.protocol)) throw new Error('열 수 없는 주소예요.');
      return openLink(link.href);
    },
  };
  let times = [];
  async function onMessage(event) {
    if (onMap(event)) return;
    if (event.source !== frame.contentWindow || event.data?.haru !== 1) return; // 이 틀에서 온 말만
    const {id: number, call, arg} = event.data;
    if (call === 'place') { put(arg); return; }
    if (call === 'map') { setMap(arg); return; }
    if (call === 'tint') { if (/^rgba?\([\d., ]+\)$/.test(String(arg))) onTint(String(arg)); return; }
    if (call === 'broken') { onBroken(String(arg).slice(0, 300)); return; }
    if (typeof number !== 'number') return;
    try {
      const now = Date.now();
      times = times.filter(at => now - at < 60000);
      if (times.length >= CALLS_PER_MINUTE) throw new Error('너무 자주 불렀어요. 잠시 후 다시 해 주세요.');
      times.push(now);
      if (!Object.hasOwn(calls, String(call))) throw new Error('할 수 없는 일이에요.');
      tell({id: number, ok: true, value: await calls[call](arg)});
    } catch (error) {
      tell({id: number, ok: false, error: error.message});
    }
  }
  // 틀이 바깥 주소로 나가려다 막히면 부모 화면에 알려 옴 → 틀은 빈 화면이 되므로 다시 엶
  function onViolation(event) {
    if (/^(frame-src|child-src|default-src)/.test(event.effectiveDirective || event.violatedDirective)) onLeave();
  }
  addEventListener('message', onMessage);
  document.addEventListener('securitypolicyviolation', onViolation);
  place.replaceChildren(layer);
  return {
    saved: sync.settled,
    close() {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', lookAgain);
      removeEventListener('message', onMessage);
      document.removeEventListener('securitypolicyviolation', onViolation);
      PHONE.awake(false);
      layer.remove();
    },
  };
}
