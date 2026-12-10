// 설정 › 위치: 위치 전용 토큰 만들기·끊기, 위치 앱(OwnTracks)에 설정 넣기, 사건이 잘 오는지 보기. 서버 쪽은 core/location.mjs.
// 토큰 원문은 만들 때 한 번만 받습니다. 구역(집·회사)은 대중교통에 저장한 길의 장소로 만들고, 좌표는 이 기기에서 앱으로만 넘어갑니다.
import {getJson, postJson} from '/api.js';
import {loadMe, toast} from '/shell.js';
import {syncedStorage} from '/sync.js';
import {agoText} from '/settings/account/devices.js';
import {buildConfig, configLink, eventText, placesFromTrips, removedSince, sentOf} from '/settings/location/config.js';

const $ = id => document.getElementById(id);
const PREFS_KEY = 'haru-location-v1'; // 계정별 저장 (core/location.mjs LOCATION_KEY)
const TRIPS_KEY = 'commute-pilot-trips-v2';

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function readJson(key, fallback) {
  try { return JSON.parse(syncedStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

let freshToken = '';
let hasTokens = false; // 이 계정에 위치 토큰이 하나라도 있는지 (없으면 처음 설정 → 구역만 넣기를 막음)
const places = placesFromTrips(readJson(TRIPS_KEY, []));
const picked = new Set(places.map(place => place.name));

function emptyRow(title, note) {
  const row = el('div', 'row');
  const text = el('span', 'row-text');
  text.append(el('strong', '', title), el('small', '', note));
  row.append(text);
  return row;
}

async function renderTokens() {
  const {tokens} = await getJson('/api/location/tokens');
  hasTokens = tokens.length > 0;
  updateLink();
  if (!tokens.length) return $('tokens').replaceChildren(emptyRow('아직 토큰이 없어요', '아래 ‘새 토큰 만들기’로 시작하세요'));
  $('tokens').replaceChildren(...tokens.map(token => {
    const row = el('div', 'row');
    const text = el('span', 'row-text');
    text.append(el('strong', '', token.name), el('small', '', `${token.prefix}… · 만든 때 ${agoText(token.createdAt)} · ${token.lastUsedAt ? `마지막 사용 ${agoText(token.lastUsedAt)}` : '아직 안 씀'}`));
    const revoke = el('button', 'pill-button small danger', '끊기');
    revoke.type = 'button';
    revoke.onclick = async () => {
      if (!confirm(`‘${token.name}’ 토큰을 끊을까요? 이 토큰을 넣은 폰은 더 이상 위치 사건을 보내지 못해요.`)) return;
      try {
        await postJson('/api/location/revoke', {id: token.id});
        toast('토큰을 끊었어요.');
        renderTokens();
      } catch (error) {
        toast(error.message);
      }
    };
    row.append(text, revoke);
    return row;
  }));
}

function renderPlaces() {
  if (!places.length) return $('places').replaceChildren(emptyRow('저장한 길이 없어요', '대중교통에서 집 → 회사 길을 저장하면 그 장소가 여기에 나와요'));
  $('places').replaceChildren(...places.map(place => {
    const row = el('label', 'row');
    const text = el('span', 'row-text');
    text.append(el('strong', '', place.name));
    const box = el('input', 'switch');
    box.type = 'checkbox';
    box.checked = picked.has(place.name);
    box.onchange = () => {
      if (box.checked) picked.add(place.name); else picked.delete(place.name);
      updateLink();
    };
    row.append(text, box);
    return row;
  }));
}

const pickedPlaces = () => places.filter(place => picked.has(place.name));
const isIphone = /iPhone|iPad|iPod/.test(navigator.userAgent);
// 지난번에 넣었는데 이번엔 빠진 구역은 앱에서 지우게 함(아이폰만). 넣은 목록은 계정에 기억(이름·번호만)
const removedNow = () => (isIphone ? removedSince(readJson(PREFS_KEY, {})?.sent, pickedPlaces()) : []);
const currentConfig = () => buildConfig({origin: location.origin, token: freshToken, places: pickedPlaces(), removed: removedNow()});
// 링크를 눌렀거나 복사했으면 넣은 것으로 기억. 조금 뒤에 적어야 지금 누른 링크(지울 구역 포함)가 그대로 열림
function rememberSent() {
  const sent = sentOf(pickedPlaces());
  setTimeout(() => {
    syncedStorage.setItem(PREFS_KEY, JSON.stringify({...readJson(PREFS_KEY, {}), sent}));
    updateLink();
  }, 1500);
}

function updateLink() {
  // 토큰을 방금 만들었으면 전체 설정, 아니면 구역만(이미 설정한 폰에 길이 바뀌었을 때)
  const regionsOnly = !freshToken && hasTokens;
  const ready = Boolean(freshToken) || (regionsOnly && (picked.size > 0 || removedNow().length > 0));
  $('open-app').toggleAttribute('aria-disabled', !ready);
  $('open-app').href = ready ? configLink(currentConfig()) : '#';
  $('open-app').textContent = regionsOnly ? 'OwnTracks에 구역만 다시 넣기' : 'OwnTracks에 설정 넣기';
  $('copy-link').disabled = !ready;
  $('setup-note').textContent = freshToken
    ? '방금 만든 토큰과 고른 구역이 들어간 설정이에요. 이 폰에 OwnTracks가 깔려 있으면 아래 버튼으로 바로 넣을 수 있어요.'
    : regionsOnly
      ? '이미 설정한 폰은 토큰 없이 구역만 다시 넣을 수 있어요(길이 바뀌었을 때). 새 폰을 처음 설정하려면 먼저 위에서 새 토큰을 만들어 주세요.'
      : '먼저 위 ‘1. 위치 토큰’에서 새 토큰 만들기를 눌러 주세요. 그러면 아래 버튼이 켜져요.';
}

async function renderEvents() {
  const {events} = await getJson('/api/location/events');
  $('clear-events').hidden = !events.length;
  if (!events.length) return $('events').replaceChildren(emptyRow('아직 받은 사건이 없어요', '폰에 앱을 설정하고 집이나 회사를 드나들면 여기에 쌓여요'));
  $('events').replaceChildren(...events.map(event => {
    const {title, detail} = eventText(event);
    return emptyRow(title, detail);
  }));
}

if (typeof document !== 'undefined') {
  $('new-token').onclick = async () => {
    const name = prompt('토큰 이름 (예: 내 아이폰)', '내 폰');
    if (name === null) return;
    try {
      const made = await postJson('/api/location/token', {name});
      freshToken = made.token;
      $('token-value').textContent = made.token;
      $('manual-url').textContent = `${location.origin}/api/location/owntracks`;
      $('token-card').hidden = false;
      updateLink();
      renderTokens();
    } catch (error) {
      toast(error.message);
    }
  };

  $('open-app').onclick = event => {
    if ($('open-app').hasAttribute('aria-disabled')) { event.preventDefault(); toast('먼저 위에서 새 토큰을 만들어 주세요.'); return; }
    rememberSent();
  };

  $('copy-link').onclick = async () => {
    if ($('copy-link').disabled) return;
    try {
      await navigator.clipboard.writeText(configLink(currentConfig()));
      rememberSent();
      toast('설정 링크를 복사했어요. 그 폰의 브라우저 주소 칸에 붙여 넣어 여세요.');
    } catch {
      toast('복사하지 못했어요. 다시 눌러 주세요.');
    }
  };

  const notify = $('notify');
  notify.checked = readJson(PREFS_KEY, {})?.notify === true;
  notify.onchange = () => {
    syncedStorage.setItem(PREFS_KEY, JSON.stringify({...readJson(PREFS_KEY, {}), notify: notify.checked}));
    toast(notify.checked ? '구역을 드나들 때 알림을 보내요.' : '알림을 껐어요.');
  };

  $('refresh-events').onclick = () => renderEvents().catch(error => toast(error.message));
  $('clear-events').onclick = async () => {
    if (!confirm('받은 위치 사건 기록을 모두 지울까요?')) return;
    try {
      await postJson('/api/location/events/clear', {});
      renderEvents();
    } catch (error) {
      toast(error.message);
    }
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('location-on').hidden) renderEvents().catch(() => {}); });

  loadMe().then(me => {
    const local = me.enabled === false && ['127.0.0.1', 'localhost'].includes(location.hostname);
    const allowed = local || me.account?.role === 'admin' || Boolean(me.account?.features?.includes('transit'));
    $('location-on').hidden = !allowed;
    $('location-off').hidden = allowed;
    if (!allowed) return;
    renderPlaces();
    updateLink();
    renderTokens().catch(error => toast(error.message));
    renderEvents().catch(error => toast(error.message));
  });
}
