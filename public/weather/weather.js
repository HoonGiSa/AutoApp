// 날씨 화면: 현재 위치 또는 내가 추가한 지역을 고르면 지금 날씨, 오늘 최저·최고, 6시간 예보를 보여줍니다.
// 지역은 검색해서 추가하고, 편집에서 지웁니다.
import {toast} from '/shell.js';
import {LAST_PLACE_KEY, searchWeatherPlaces, shareMood, watchWeather} from '/weather/weather-data.js';
import {createPlaceStore} from '/weather/my-places.js';
import {syncedStorage} from '/sync.js';
import {currentBlock, el, factsLine} from '/weather/weather-view.js';
import {dailyList, hourlyChart, infoTiles} from '/weather/weather-charts.js';

const $ = id => document.getElementById(id);
const store = createPlaceStore(syncedStorage);
const SELECTED_KEY = LAST_PLACE_KEY; // 마지막으로 고른 지역 {current: true} | {id} (이 기기에만)

let places = [];
let editing = false;
let version = 0;

function readSelected() {
  try {
    const saved = JSON.parse(localStorage.getItem(SELECTED_KEY));
    if (saved?.current === true || typeof saved?.id === 'string') return saved;
  } catch {}
  return null;
}
function writeSelected(selected) {
  try { localStorage.setItem(SELECTED_KEY, JSON.stringify(selected)); } catch {}
}

// 고른 지역이 지워졌거나 없으면 첫 지역(없으면 현재 위치)으로
function selectedPlace() {
  const saved = readSelected();
  if (saved?.current) return {current: true};
  const found = places.find(p => p.id === saved?.id) || places[0];
  return found ? {id: found.id, name: found.name, lat: found.lat, lon: found.lon} : {current: true};
}

// ── 지역 칩 ──

function chip(label, selected, onClick, extraClass = '') {
  const button = el('button', `place-chip ${extraClass}`.trim(), label);
  button.type = 'button';
  if (selected !== null) {
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', String(selected));
  }
  button.onclick = onClick;
  return button;
}

function renderChips() {
  const current = selectedPlace();
  const chips = [];
  if (!editing) chips.push(chip('📍 현재 위치', Boolean(current.current), () => select({current: true})));
  for (const place of places) {
    if (editing) {
      const remove = chip(`${place.name} ✕`, null, () => removePlace(place), 'removable');
      remove.setAttribute('aria-label', `${place.name} 지우기`);
      chips.push(remove);
    } else {
      chips.push(chip(place.name, current.id === place.id, () => select({id: place.id})));
    }
  }
  if (!editing) chips.push(chip('＋ 지역 추가', null, openSearch, 'add'));
  $('places').replaceChildren(...chips);
  $('edit-places').textContent = editing ? '완료' : '편집';
  $('edit-places').hidden = !places.length && !editing;
}

function select(selected) {
  writeSelected(selected);
  renderChips();
  show();
}

async function removePlace(place) {
  if (!confirm(`‘${place.name}’을(를) 내 지역에서 지울까요?`)) return;
  await store.remove(place.id);
  places = await store.list();
  if (!places.length) editing = false;
  renderChips();
  show();
  toast('지역을 지웠어요.');
}

$('edit-places').onclick = () => {
  editing = !editing;
  renderChips();
};

// ── 날씨 카드 ──

async function show() {
  const current = ++version;
  const place = selectedPlace();
  $('weather-card').replaceChildren(el('p', 'widget-empty', place.current ? '현재 위치를 확인하고 있어요…' : '날씨를 불러오는 중…'));
  for (const id of ['hourly-card', 'info-card', 'daily-card']) $(id).hidden = true;
  try {
    // 지난번 날씨를 먼저 그리고, 새 위치·새 날씨가 오면 바꿔 그림
    await watchWeather(place, weather => { if (current === version) draw(weather); });
  } catch (error) {
    if (current !== version) return;
    if (error.status === 503 && /KMA/.test(error.message)) {
      $('weather-card').hidden = true;
      $('setup').hidden = false;
      return;
    }
    $('weather-card').replaceChildren(el('p', 'widget-empty', error.message));
  }
}

function draw(weather) {
  $('setup').hidden = true;
  $('weather-card').hidden = false;
  const checked = weather.observedAt ? new Date(weather.observedAt).toLocaleTimeString('ko-KR', {hour: 'numeric', minute: '2-digit'}) : '';
  $('weather-card').replaceChildren(
    el('div', 'weather-place', `${weather.place}${checked ? ` · ${checked} 관측` : ''}`),
    currentBlock(weather, {large: true}),
    factsLine(weather),
  );
  $('hourly').replaceChildren(hourlyChart(weather));
  $('info').replaceChildren(infoTiles(weather));
  $('daily').replaceChildren(dailyList(weather));
  $('weekly-note').textContent = weather.weeklyNote || '';
  $('weekly-note').hidden = !weather.weeklyNote;
  for (const id of ['hourly-card', 'info-card', 'daily-card']) $(id).hidden = false;
  shareMood(weather);
}

// ── 지역 추가 (검색 시트) ──

let searchVersion = 0;
let searchTimer = null;

function openSearch() {
  $('place-query').value = '';
  $('place-results').replaceChildren();
  $('place-sheet').showModal();
  $('place-query').focus();
}

async function search() {
  const query = $('place-query').value.trim();
  const current = ++searchVersion;
  if (query.length < 2) return $('place-results').replaceChildren();
  $('place-results').replaceChildren(el('p', 'widget-empty', '찾는 중…'));
  try {
    const found = await searchWeatherPlaces(query);
    if (current !== searchVersion) return;
    if (!found.length) return $('place-results').replaceChildren(el('p', 'widget-empty', '찾는 지역이 없어요. 다른 이름으로 찾아보세요.'));
    $('place-results').replaceChildren(...found.map(place => {
      const item = el('button', 'place-result');
      item.type = 'button';
      item.append(el('strong', '', place.name), el('span', '', place.address));
      item.onclick = () => addPlace(place);
      return item;
    }));
  } catch (error) {
    if (current === searchVersion) $('place-results').replaceChildren(el('p', 'widget-empty', error.message));
  }
}

async function addPlace(place) {
  try {
    const saved = await store.add(place);
    places = await store.list();
    $('place-sheet').close();
    select({id: saved.id});
    toast(`‘${saved.name}’을(를) 내 지역에 추가했어요.`);
  } catch (error) {
    toast(error.message);
  }
}

$('place-query').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 350);
});
$('place-search').addEventListener('submit', event => {
  event.preventDefault();
  clearTimeout(searchTimer);
  search();
});
$('place-sheet-close').onclick = () => $('place-sheet').close();

// ── 시작 ──

try {
  places = await store.list();
} catch (error) {
  toast(error.message);
}
renderChips();
show();
