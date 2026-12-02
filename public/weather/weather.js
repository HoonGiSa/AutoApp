// 날씨 화면: 지역(또는 현재 위치)을 고르면 지금 날씨, 오늘 최저·최고, 6시간 예보를 보여줍니다.
import {toast} from '/shell.js';
import {loadRegions, loadWeather, shareMood} from '/weather/weather-data.js';
import {currentBlock, el, factsLine, hourlyStrip} from '/weather/weather-view.js';

const $ = id => document.getElementById(id);
const PLACE_KEY = 'haru-weather-place-v1'; // 마지막으로 고른 지역 (이 기기에만)

function savedPlace() {
  try {
    const place = JSON.parse(localStorage.getItem(PLACE_KEY));
    if (place?.current === true || typeof place?.region === 'string') return place;
  } catch {}
  return {region: 'seoul-jung'};
}

let place = savedPlace();
let version = 0;

function renderChips(regions) {
  const choices = [{label: '현재 위치', place: {current: true}}, ...regions.map(r => ({label: r.name, place: {region: r.id}}))];
  $('places').replaceChildren(...choices.map(choice => {
    const chip = el('button', 'place-chip', choice.label);
    chip.type = 'button';
    chip.setAttribute('role', 'radio');
    const selected = choice.place.current ? place.current : choice.place.region === place.region;
    chip.setAttribute('aria-checked', String(Boolean(selected)));
    chip.onclick = () => {
      place = choice.place;
      try { localStorage.setItem(PLACE_KEY, JSON.stringify(place)); } catch {}
      renderChips(regions);
      show();
    };
    return chip;
  }));
}

async function show() {
  const current = ++version;
  $('weather-card').replaceChildren(el('p', 'widget-empty', place.current ? '현재 위치를 확인하고 있어요…' : '날씨를 불러오는 중…'));
  try {
    const weather = await loadWeather(place);
    if (current !== version) return;
    $('setup').hidden = true;
    $('weather-card').hidden = false;
    const checked = weather.observedAt ? new Date(weather.observedAt).toLocaleTimeString('ko-KR', {hour: 'numeric', minute: '2-digit'}) : '';
    $('weather-card').replaceChildren(
      el('div', 'weather-place', `${weather.place}${checked ? ` · ${checked} 관측` : ''}`),
      currentBlock(weather, {large: true}),
      factsLine(weather),
      hourlyStrip(weather, 6),
    );
    shareMood(weather);
  } catch (error) {
    if (current !== version) return;
    if (error.status === 503) {
      $('weather-card').hidden = true;
      $('setup').hidden = false;
      return;
    }
    $('weather-card').replaceChildren(el('p', 'widget-empty', error.message));
    toast(error.message);
  }
}

try {
  renderChips(await loadRegions());
} catch {
  toast('지역 목록을 불러오지 못했어요.');
}
show();
