// 날씨 화면과 홈 위젯이 같이 쓰는 날씨 불러오기.
// 현재 위치는 소수 둘째 자리(약 1km)까지만 서버로 보내고, 서버는 기상청에 격자 번호(약 5km)만 보냅니다.

import {createPlaceStore} from '/weather/my-places.js';
import {syncedStorage} from '/sync.js';
import {watchWeatherWith} from '/weather/weather-quick.js';

const API = '/api/weather';
// 날씨 화면에서 마지막으로 고른 지역 {current: true} | {id} (이 기기에만)
export const LAST_PLACE_KEY = 'haru-weather-place-v1';

async function get(path) {
  const response = await fetch(path);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return data;
}


function currentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('이 브라우저는 위치 기능을 지원하지 않아요.'));
    navigator.geolocation.getCurrentPosition(
      position => resolve(position.coords),
      error => reject(new Error(error.code === 1 ? '위치 권한이 꺼져 있어요. 설정에서 허용하거나 지역을 골라 주세요.' : '현재 위치를 확인하지 못했어요.')),
      {maximumAge: 10 * 60 * 1000, timeout: 10000},
    );
  });
}

// 지역 검색 (동네·주소·장소 이름) → [{name, address, lat, lon}]
export const searchWeatherPlaces = query => get(`${API}/places?` + new URLSearchParams({q: query})).then(data => data.places);

// place: {current: true} (현재 위치) | {name, lat, lon} (내가 추가한 지역) | {region: '<기본 지역 id>'} (예전 위젯)
export async function loadWeather(place) {
  if (place?.current) {
    const {latitude, longitude} = await currentPosition();
    return get(`${API}/now?` + new URLSearchParams({lat: latitude.toFixed(2), lon: longitude.toFixed(2)}));
  }
  if (Number.isFinite(place?.lat) && Number.isFinite(place?.lon)) {
    const weather = await get(`${API}/now?` + new URLSearchParams({lat: place.lat.toFixed(2), lon: place.lon.toFixed(2)}));
    return {...weather, place: place.name || weather.place};
  }
  return get(`${API}/now?` + new URLSearchParams({region: place?.region || 'seoul-jung'}));
}

// 날씨를 받는 대로 show(weather, {cached})를 부릅니다: 지난번 날씨를 먼저, 새 위치·새 날씨가 오면 다시 (weather-quick.js)
export const watchWeather = (place, show) => watchWeatherWith({
  place, show, currentPosition, storage: localStorage,
  get: query => get(`${API}/now?` + new URLSearchParams(query)),
});

// 화면 바탕색 분위기를 날씨에 맞춥니다 (theme.js가 처리, 설정에서 끌 수 있음).
export function shareMood(weather) {
  if (weather?.now?.mood) window.HaruTheme?.setWeather(weather.now); // 날씨 효과(비·눈·햇살·바람)에도 씁니다.
}

export const degrees = value => (typeof value === 'number' ? `${Math.round(value)}°` : '–');

// 날씨 화면에서 마지막으로 본 지역. 현재 위치였다면 위치 권한이 이미 허용된 경우에만 현재 위치를 쓰고
// (설정 화면에서 갑자기 권한을 묻지 않도록), 아니면 내가 추가한 첫 지역을 씁니다.
async function lastPlace() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(LAST_PLACE_KEY)); } catch {}
  if (saved?.current) {
    const permission = await navigator.permissions?.query({name: 'geolocation'}).catch(() => null);
    if (permission?.state === 'granted') return {current: true};
  }
  const places = await createPlaceStore(syncedStorage).list().catch(() => []);
  const found = places.find(p => p.id === saved?.id) || places[0];
  return found ? {name: found.name, lat: found.lat, lon: found.lon} : {region: 'seoul-jung'};
}

// 바탕 분위기용 날씨가 없거나 오래됐을 때(예: 설정 › 화면의 분위기 설명) 마지막으로 본 지역의 날씨를 받아 둡니다.
export async function refreshMoodWeather() {
  const weather = await loadWeather(await lastPlace());
  shareMood(weather);
  return weather;
}
