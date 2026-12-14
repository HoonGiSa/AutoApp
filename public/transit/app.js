import {createTripRepository, tripPath} from '/transit/storage.js';
import {syncedStorage} from '/sync.js';
import {arrivalMessage} from '/transit/arrival-display.js';
import {searchRoutes} from '/transit/route-search.js';
import {routeKey, orderRoutes, pinsOf} from '/transit/route-pins.js';
import {lineColor, shortLine} from '/transit/line-colors.js';
import {el, colored, clock, minutesText, durationLine, metaLine, segmentBar, lineChips, isSoon, quickLabel, WALK, SUBWAY} from '/transit/route-view.js';
import {ICONS, hueAt, toast} from '/shell.js';
import {TRANSIT_ICONS} from '/transit/icons.js';

// 대중교통 화면.
// 흐름: 자주 가는 길을 누르거나 출발지·도착지를 고르면 → 바로 경로를 찾고
//       → 가장 좋은 경로를 펼쳐 승차 지점의 실시간 도착정보를 보여줍니다.
// 경유지(선택): '+ 경유지'로 칸을 열고 고르면 그곳을 거치는 경로만 찾습니다 (늘 타는 환승 길이 목록에 안 나올 때).

const API = '/api/transit';
const SIDES = ['origin', 'via', 'destination'];
const LIVE_REFRESH_MS = 30000;
const SEARCH_DELAY_MS = 350;

const repository = createTripRepository(syncedStorage);

const $ = id => document.getElementById(id);
const state = {origin: null, via: null, destination: null};
let trips = []; // 저장한 이동 (화면 표시용 사본)
let activeTripId = null;
let editing = false;

// 오래된 응답이 최신 화면을 덮어쓰지 않도록 요청마다 번호를 매깁니다.
let suggestVersion = 0;
let routeVersion = 0;
let searchTimer = null;
const live = {version: 0, timer: null, resume: null};

$('swap').innerHTML = ICONS.swap;
$('refresh-routes').innerHTML = ICONS.refresh;

// ── 공통 도우미 ─────────────────────────────

function icon(name) {
  const span = el('span', 'step-icon');
  span.innerHTML = TRANSIT_ICONS[name]; // icons.js에 직접 적은 SVG입니다.
  return span;
}

async function get(path) {
  const response = await fetch(path);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const samePlace = (a, b) => a && b && String(a.x) === String(b.x) && String(a.y) === String(b.y);
const sameVia = (a, b) => (!a && !b) || samePlace(a, b);
const matchingTrip = () => trips.find(t => samePlace(t.origin, state.origin) && samePlace(t.destination, state.destination) && sameVia(t.via, state.via));
// 경유지만 다른 저장한 길: 경유지를 넣거나 빼고 저장하면 이 길을 고칩니다 (같은 이름이라 새로 저장이 막히던 것)
const sameEndsTrip = () => trips.find(t => samePlace(t.origin, state.origin) && samePlace(t.destination, state.destination));

// 경유지 칸: 열려 있으면 경유지를 골라야 경로를 찾습니다.
const viaOpen = () => !$('via-form').hidden;
function showVia(open) {
  $('via-form').hidden = !open;
  $('via-divider').hidden = !open;
  $('add-via').hidden = open;
  if (!open) setPlace('via', null);
}
// 아직 안 고른 칸 (출발 → 경유지 → 도착 순)
const missingSide = () => ['origin', ...(viaOpen() ? ['via'] : []), 'destination'].find(side => !state[side]);

function stopLive() {
  live.version++;
  live.resume = null;
  clearTimeout(live.timer);
}

// ── 출발지·도착지 입력 ─────────────────────────────

function setPlace(side, place, {keepText = false} = {}) {
  state[side] = place;
  if (place) $(side).value = place.name;
  else if (!keepText) $(side).value = '';
  $(side + '-form').classList.toggle('selected', Boolean(place));
  $(side + '-form').querySelector('.clear').hidden = !$(side).value;
}

function hideSuggestions() {
  suggestVersion++;
  clearTimeout(searchTimer);
  $('suggestions').hidden = true;
  $('suggestions').replaceChildren();
}

function clearRoutes() {
  stopLive();
  routeVersion++;
  $('results').hidden = true;
  $('route-list').replaceChildren();
}

async function fetchPlaces(q, kind) {
  return (await get(`${API}/places?` + new URLSearchParams({q, kind}))).places;
}

// 장소 이름으로 먼저 찾고, 없으면 주소로 다시 찾습니다.
async function searchPlaces(side) {
  const query = $(side).value.trim();
  if (query.length < 2) return hideSuggestions();
  const current = ++suggestVersion;
  try {
    let places = await fetchPlaces(query, 'keyword');
    if (!places.length && current === suggestVersion) places = await fetchPlaces(query, 'address');
    if (current !== suggestVersion) return;
    renderSuggestions(side, places);
  } catch (error) {
    if (current === suggestVersion) toast(error.message);
  }
}

function renderSuggestions(side, places) {
  const box = $('suggestions');
  box.hidden = false;
  if (!places.length) {
    box.replaceChildren(el('p', 'suggestion-empty', '검색 결과가 없어요. 다른 이름이나 주소로 찾아보세요.'));
    return;
  }
  box.replaceChildren(...places.map(place => {
    const item = el('button', 'suggestion');
    item.type = 'button';
    item.append(el('strong', '', place.name), el('span', '', place.address));
    item.onclick = () => choosePlace(side, place);
    return item;
  }));
}

function choosePlace(side, place) {
  hideSuggestions();
  setPlace(side, place);
  activeTripId = matchingTrip()?.id ?? null;
  renderFavorites();
  const missing = missingSide();
  if (missing) $(missing).focus();
  else {
    $(side).blur();
    findRoutes();
  }
}

for (const side of SIDES) {
  $(side).addEventListener('input', () => {
    if (state[side]) {
      setPlace(side, null, {keepText: true});
      activeTripId = null;
      clearRoutes();
      renderFavorites();
    }
    $(side + '-form').querySelector('.clear').hidden = !$(side).value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => searchPlaces(side), SEARCH_DELAY_MS);
  });
  $(side + '-form').addEventListener('submit', event => {
    event.preventDefault();
    clearTimeout(searchTimer);
    searchPlaces(side);
  });
  $(side + '-form').querySelector('.clear').onclick = () => {
    hideSuggestions();
    if (side === 'via') {
      // 경유지 빼기: 칸을 닫고, 출발·도착이 있으면 바로 다시 찾음
      showVia(false);
      activeTripId = matchingTrip()?.id ?? null;
      renderFavorites();
      if (state.origin && state.destination) findRoutes();
      return;
    }
    setPlace(side, null);
    activeTripId = null;
    clearRoutes();
    renderFavorites();
    $(side).focus();
  };
}

$('add-via').onclick = () => {
  showVia(true);
  clearRoutes();
  $('via').focus();
};

// 출발·도착만 바꿈 (경유지는 돌아오는 길에도 그대로)
$('swap').onclick = () => {
  hideSuggestions();
  const before = {origin: {place: state.origin, text: $('origin').value}, destination: {place: state.destination, text: $('destination').value}};
  for (const [side, other] of [['origin', 'destination'], ['destination', 'origin']]) {
    const {place, text} = before[other];
    setPlace(side, place, {keepText: true});
    if (!place) $(side).value = text; // 아직 고르지 않은 검색어도 함께 바꿉니다.
    $(side + '-form').querySelector('.clear').hidden = !$(side).value;
  }
  activeTripId = matchingTrip()?.id ?? null;
  renderFavorites();
  if (!missingSide()) findRoutes();
  else clearRoutes();
};

// ── 자주 가는 길 (저장한 이동) ─────────────────────────────

async function renderFavorites() {
  try {
    trips = await repository.list();
  } catch (error) {
    trips = [];
    toast('저장 목록을 읽지 못했습니다. ' + error.message);
  }
  if (!trips.length) editing = false;
  $('edit-favorites').hidden = !trips.length;
  $('edit-favorites').textContent = editing ? '완료' : '편집';

  const box = $('favorites');
  if (!trips.length) {
    box.replaceChildren(el('p', 'card favorites-empty', '경로를 찾은 뒤 ☆ 저장을 누르면 여기서 바로 조회할 수 있어요.'));
  } else {
    box.replaceChildren(...trips.map((trip, index) => {
      const chip = el('button', `card favorite ${hueAt(index)}` + (trip.id === activeTripId ? ' active' : ''));
      chip.type = 'button';
      chip.append(el('strong', '', trip.name), el('span', '', tripPath(trip)));
      if (editing) {
        chip.append(el('span', 'remove', '−'));
        chip.setAttribute('aria-label', trip.name + ' 삭제');
        chip.onclick = () => removeTrip(trip);
      } else {
        chip.onclick = () => loadTrip(trip);
      }
      return chip;
    }));
  }
  updateSaveButton();
}

function loadTrip(trip) {
  hideSuggestions();
  activeTripId = trip.id;
  setPlace('origin', trip.origin);
  showVia(Boolean(trip.via));
  if (trip.via) setPlace('via', trip.via);
  setPlace('destination', trip.destination);
  renderFavorites();
  findRoutes();
}

async function removeTrip(trip) {
  if (!confirm(`‘${trip.name}’을(를) 삭제할까요?`)) return;
  try {
    await repository.remove(trip.id);
    if (activeTripId === trip.id) activeTripId = null;
    await renderFavorites();
    toast('삭제했어요.');
  } catch {
    toast('삭제하지 못했습니다. 브라우저 저장 설정을 확인하세요.');
  }
}

$('edit-favorites').onclick = () => {
  editing = !editing;
  renderFavorites();
};

function updateSaveButton() {
  const match = matchingTrip();
  const ends = match ? null : sameEndsTrip();
  $('save-trip').textContent = match ? `★ ${match.name}` : ends ? `☆ ${ends.name}에 저장` : '☆ 저장';
  $('save-trip').setAttribute('aria-label', match ? `저장한 길 ‘${match.name}’ 이름 바꾸기`
    : ends ? `바꾼 경유지를 ‘${ends.name}’에 저장` : '자주 가는 길에 저장');
}

$('save-trip').onclick = () => {
  if (missingSide()) return;
  const match = matchingTrip();
  $('save-summary').textContent = tripPath(state);
  $('trip-name').value = (match || sameEndsTrip())?.name || '';
  $('save-error').hidden = true;
  $('save-dialog').showModal();
  $('trip-name').focus();
};

$('save-cancel').onclick = () => $('save-dialog').close();

$('save-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    // 같은 길이면 그 길을, 경유지만 다른 길은 이름이 같을 때 그 길을 고칩니다 (이름을 바꾸면 새 길)
    const ends = sameEndsTrip();
    const id = matchingTrip()?.id ?? (ends && $('trip-name').value.trim() === ends.name ? ends.id : null);
    const trip = await repository.save({
      id,
      name: $('trip-name').value,
      origin: state.origin,
      destination: state.destination,
      via: state.via,
    });
    activeTripId = trip.id;
    $('save-dialog').close();
    await renderFavorites();
    addPinButtons(trip);
    toast(`‘${trip.name}’(으)로 저장했어요.`);
  } catch (error) {
    $('save-error').textContent = error.message || '저장하지 못했습니다.';
    $('save-error').hidden = false;
  }
});

// 다른 탭에서 저장 목록이 바뀌면 다시 그립니다.
window.addEventListener('storage', () => renderFavorites());

// ── 경로 찾기 ─────────────────────────────

// fresh: ↻을 눌렀을 때만 서버가 저장한 경로(12시간, ODsay 하루 30회 아끼기) 대신 새로 받음
async function findRoutes({fresh = false} = {}) {
  if (missingSide()) return;
  stopLive();
  const current = ++routeVersion;
  const origin = state.origin;
  const destination = state.destination;
  const via = state.via;
  $('results').hidden = false;
  $('results-meta').textContent = '경로를 찾고 있어요…';
  $('refresh-routes').classList.add('spinning');
  $('refresh-routes').disabled = true;
  $('route-list').replaceChildren();
  try {
    const data = await searchRoutes({sx: origin.x, sy: origin.y, ex: destination.x, ey: destination.y, ...(via ? {vx: via.x, vy: via.y} : {}), ...(fresh ? {fresh: 1} : {})});
    if (current !== routeVersion) return;
    const fetchedAt = new Date(data.fetchedAt);
    $('results-meta').textContent = data.routes.length
      ? `${via ? `${via.name} 경유 · ` : ''}${data.routes.length}개 경로 · ${clock(fetchedAt)} 기준`
      : '조회 가능한 경로가 없어요. 장소를 확인해 주세요.';
    // 저장한 길이면 즐겨찾기한 경로를 맨 위로 올립니다.
    const trip = matchingTrip();
    const routes = orderRoutes(data.routes, pinsOf(trip));
    const cards = routes.map(route => routeCard(route, {origin, destination, fetchedAt, tripId: trip?.id}));
    $('route-list').replaceChildren(...cards);
    if (cards.length) openRoute(cards[0], routes[0], {origin, destination}); // 맨 위 경로(즐겨찾기 또는 가장 좋은 경로)는 바로 펼칩니다.
  } catch (error) {
    if (current === routeVersion) {
      $('results-meta').textContent = '경로를 찾지 못했어요.';
      toast(error.message);
    }
  } finally {
    if (current === routeVersion) {
      $('refresh-routes').classList.remove('spinning');
      $('refresh-routes').disabled = false;
    }
  }
}

$('refresh-routes').onclick = () => findRoutes({fresh: true});

function routeCard(route, context) {
  const card = el('article', 'card route-card');
  const summary = el('button', 'route-summary');
  summary.type = 'button';
  summary.setAttribute('aria-expanded', 'false');

  const top = durationLine(route, context.fetchedAt);
  top.append(el('span', 'chevron', '›'));
  summary.append(top, metaLine(route), segmentBar(route), lineChips(route));
  const detail = el('div', 'route-detail');
  detail.hidden = true;
  card.append(summary, detail);
  card.route = route;
  if (context.tripId) card.append(pinButton(route, context.tripId));

  summary.onclick = () => {
    if (card.classList.contains('open')) closeRoute(card);
    else openRoute(card, route, context);
  };
  return card;
}

// 방금 저장한 길이면 다시 찾지 않고 보이는 경로 카드에 별을 붙입니다 (있던 별은 이 길 기준으로 다시 붙임).
function addPinButtons(trip) {
  const pins = pinsOf(trip);
  for (const card of document.querySelectorAll('#route-list .route-card')) {
    if (!card.route) continue;
    card.querySelector('.pin-route')?.remove();
    card.append(pinButton({...card.route, isPinned: pins.includes(routeKey(card.route))}, trip.id));
  }
}

// 경로 즐겨찾기 별: 저장한 길을 조회했을 때만 보입니다. 누르면 다음 조회부터 맨 위에 나옵니다.
// 지금 목록 순서는 그대로 둡니다 (누르는 중에 카드가 움직이지 않도록).
function showPin(button, pinned) {
  button.textContent = pinned ? '★' : '☆';
  button.classList.toggle('on', pinned);
  button.setAttribute('aria-pressed', String(pinned));
  button.setAttribute('aria-label', pinned ? '경로 즐겨찾기 끄기' : '경로 즐겨찾기 — 다음 조회부터 맨 위에');
}

function pinButton(route, tripId) {
  const button = el('button', 'pin-route');
  button.type = 'button';
  button.dataset.key = routeKey(route);
  showPin(button, Boolean(route.isPinned));
  button.onclick = async () => {
    const pinned = button.getAttribute('aria-pressed') !== 'true';
    try {
      const pins = await repository.setPinned(tripId, button.dataset.key, pinned);
      // 같은 구간의 다른 카드(버스 번호만 다른 경로)도 함께 바꿉니다.
      for (const each of document.querySelectorAll('.pin-route')) showPin(each, pins.includes(each.dataset.key));
      toast(pinned ? '즐겨찾기했어요. 다음에 조회하면 맨 위에 보여요.' : '즐겨찾기를 껐어요.');
    } catch (error) {
      toast(error.message || '즐겨찾기를 저장하지 못했어요.');
    }
  };
  return button;
}

function closeRoute(card) {
  stopLive();
  card.classList.remove('open');
  card.querySelector('.route-summary').setAttribute('aria-expanded', 'false');
  card.querySelector('.route-detail').hidden = true;
}

function openRoute(card, route, context) {
  for (const other of document.querySelectorAll('.route-card.open')) closeRoute(other);
  card.classList.add('open');
  card.querySelector('.route-summary').setAttribute('aria-expanded', 'true');
  const detail = card.querySelector('.route-detail');
  detail.hidden = false;
  renderDetail(detail, route, context);
  startLive(detail, route);
}

// ── 경로 상세: 타임라인 ─────────────────────────────

function renderDetail(detail, route, {origin, destination}) {
  const head = el('div', 'live-head');
  const refresh = el('button', 'icon-button');
  refresh.type = 'button';
  refresh.innerHTML = ICONS.refresh;
  refresh.setAttribute('aria-label', '도착정보 새로고침');
  head.append(el('i', 'live-dot'), el('span', 'live-text', '실시간 도착정보 확인 중…'), refresh);

  const list = el('ol', 'timeline');
  const last = route.segments.length - 1;
  route.segments.forEach((s, index) => {
    if (s.type === WALK) {
      if (!s.minutes && index !== 0) return; // 같은 역 환승처럼 걷지 않는 구간은 숨깁니다.
      const where = index === 0 ? `${origin.name}에서 출발` : index === last ? `${destination.name}까지` : '환승하러 이동';
      const step = el('li', 'step walk');
      const body = el('div', 'step-body');
      body.append(el('div', 'step-title', `도보 ${minutesText(s.minutes)}`), el('div', 'step-sub', where));
      step.append(icon('walk'), body);
      list.append(step);
      return;
    }
    const color = lineColor(s.type, s.lines[0]);
    const step = colored(el('li', 'step'), color);
    const body = el('div', 'step-body');
    const lines = el('div', 'line-chips');
    s.lines.forEach(name => lines.append(colored(el('span', 'line-chip', shortLine(name)), lineColor(s.type, name))));
    const unit = s.type === SUBWAY ? '개 역' : '개 정류장';
    const arrivals = el('div', 'arrivals');
    arrivals.dataset.index = String(index);
    body.append(
      el('div', 'step-title', `${s.start} 승차`),
      lines,
      el('div', 'step-sub', `${s.stops ?? '—'}${unit} · ${minutesText(s.minutes)} → ${s.end} 하차`),
      arrivals,
    );
    // 지하철끼리 갈아탈 때: 탈 때 알아야 하므로 승차 구간에 내릴 칸을 같이 보여 줌
    if (s.quick) arrivals.before(el('div', 'step-quick', `빠른 환승 ${quickLabel(s.quick)}`));
    step.append(colored(icon(s.type === SUBWAY ? 'transit' : 'bus'), color), body);
    list.append(step);
  });
  const end = el('li', 'step end');
  const body = el('div', 'step-body');
  body.append(el('div', 'step-title', destination.name), el('div', 'step-sub', '도착'));
  end.append(icon('flag'), body);
  list.append(end);

  detail.replaceChildren(head, list);
}

// ── 실시간 도착정보 ─────────────────────────────

function fillArrivals(box, group) {
  box.replaceChildren();
  if (!group.items.length) {
    box.append(el('div', 'arrival-line muted', '실시간 정보를 제공하지 않는 노선이에요.'));
    return;
  }
  for (const item of group.items) {
    const label = shortLine(item.label);
    if (item.status !== 'ok') {
      box.append(el('div', 'arrival-line muted', `${label} · ${item.message}`));
      continue;
    }
    for (const arrival of item.arrivals.slice(0, 2)) {
      const line = el('div', 'arrival-line');
      const soon = isSoon(arrival);
      line.append(el('b', '', label), el('span', soon ? 'soon' : '', arrivalMessage(arrival)));
      const notes = [arrival.note, arrival.stale ? '2분 넘게 지난 정보예요' : null].filter(Boolean);
      if (notes.length) line.append(el('small', '', notes.join(' · ')));
      box.append(line);
    }
  }
}

function startLive(detail, route) {
  stopLive();
  const generation = live.version;
  const text = detail.querySelector('.live-text');
  const refresh = detail.querySelector('.live-head .icon-button');
  let busy = false;
  let auto = true;

  async function update() {
    if (busy || generation !== live.version || document.hidden) return;
    busy = true;
    clearTimeout(live.timer);
    refresh.classList.add('spinning');
    refresh.disabled = true;
    try {
      const data = await get(`${API}/arrivals?` + new URLSearchParams({route: route.arrivalToken}));
      if (generation !== live.version) return;
      for (const group of data.groups) {
        const box = detail.querySelector(`.arrivals[data-index="${group.index}"]`);
        if (box) fillArrivals(box, group);
      }
      // 연동 설정이 안 된 노선뿐이면 자동 갱신을 멈춥니다.
      auto = !data.groups.every(g => g.items.every(i => ['needs_setup', 'unsupported'].includes(i.status)));
      text.textContent = `실시간 · ${clock(new Date(data.checkedAt))} 확인` + (auto ? ' · 30초마다 갱신' : '');
    } catch (error) {
      if (generation !== live.version) return;
      text.textContent = error.message || '도착정보를 확인하지 못했어요.';
    } finally {
      busy = false;
      if (generation === live.version) {
        refresh.classList.remove('spinning');
        refresh.disabled = false;
        if (auto && !document.hidden) live.timer = setTimeout(update, LIVE_REFRESH_MS);
      }
    }
  }

  refresh.onclick = update;
  live.resume = update;
  update();
}

// 화면을 보지 않는 동안에는 자동 갱신을 멈춥니다.
document.addEventListener('visibilitychange', () => {
  clearTimeout(live.timer);
  if (!document.hidden) live.resume?.();
});

// ── 시작 ─────────────────────────────

async function init() {
  await renderFavorites();

  // 홈 화면의 바로가기(/transit/?trip=...)로 들어오면 바로 조회합니다.
  const tripId = new URLSearchParams(location.search).get('trip');
  if (tripId) {
    history.replaceState(null, '', location.pathname);
    const trip = trips.find(t => t.id === tripId);
    if (trip) loadTrip(trip);
    else toast('저장한 길을 찾지 못했어요.');
  }

  try {
    const status = await get(`${API}/status`);
    if (!(status.kakao && status.odsay)) toast('검색 서비스 설정이 필요합니다.', 6000);
  } catch {
    toast('서버에 연결하지 못했습니다.', 6000);
  }
}

init();
