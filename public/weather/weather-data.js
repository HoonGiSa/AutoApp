// 날씨 화면과 홈 위젯이 같이 쓰는 날씨 불러오기.
// 현재 위치는 소수 둘째 자리(약 1km)까지만 서버로 보내고, 서버는 기상청에 격자 번호(약 5km)만 보냅니다.

const API = '/api/weather';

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

export const loadRegions = () => get(`${API}/regions`).then(data => data.regions);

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

// place: {current: true} 또는 {region: '<지역 id>'}
export async function loadWeather(place) {
  if (place?.current) {
    const {latitude, longitude} = await currentPosition();
    return get(`${API}/now?` + new URLSearchParams({lat: latitude.toFixed(2), lon: longitude.toFixed(2)}));
  }
  return get(`${API}/now?` + new URLSearchParams({region: place?.region || 'seoul-jung'}));
}

// 화면 바탕색 분위기를 날씨에 맞춥니다 (theme.js가 처리, 설정에서 끌 수 있음).
export function shareMood(weather) {
  if (weather?.now?.mood) window.HaruTheme?.setWeather(weather.now); // 날씨 효과(비·눈·햇살·바람)에도 씁니다.
}

export const degrees = value => (typeof value === 'number' ? `${Math.round(value)}°` : '–');
