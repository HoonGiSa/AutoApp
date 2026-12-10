// 날씨를 빨리 보여 주기 (날씨 화면·홈 위젯이 weather-data.js의 watchWeather로 씀). 불러오는 파일이 없어 테스트가 그대로 돌립니다.
// 느린 곳은 두 군데: 폰이 현재 위치를 잡는 시간(몇 초)과, 서버가 그 지역 날씨를 처음 받을 때(약 1초, 그 뒤 10분은 바로).
// 그래서 ① 지난번에 받은 날씨를 먼저 보여 주고 ② 현재 위치는 지난번 위치로 먼저 물어 둔 뒤 ③ 새 위치·새 날씨가 오면 바꿔 그립니다.
// 받아 둔 값은 이 기기에만 둡니다(위치는 약 1km로 줄인 값, 로그아웃·계정이 바뀌면 지움 — sync.js DEVICE_KEYS).
const CACHE_KEY = 'haru-weather-cache-v1'; // {지역 열쇠: {at, weather}}
const POSITION_KEY = 'haru-weather-position-v1'; // {lat, lon} 소수 둘째 자리
const SHOW_MAX_MS = 3 * 60 * 60 * 1000; // 이보다 오래된 날씨는 먼저 보여 주지 않음
const FRESH_MS = 2 * 60 * 1000; // 이 안에 받은 날씨는 다시 받지 않음
const CACHE_PLACES = 6;

const fixed = coords => ({lat: Number(coords.lat ?? coords.latitude).toFixed(2), lon: Number(coords.lon ?? coords.longitude).toFixed(2)});
const placeKey = place => (place?.current ? 'current'
  : Number.isFinite(place?.lat) && Number.isFinite(place?.lon) ? `${place.lat.toFixed(2)},${place.lon.toFixed(2)}` : `region:${place?.region || 'seoul-jung'}`);

function remember(readJson, writeJson, key, weather, now) {
  const all = readJson(CACHE_KEY) || {};
  delete all[key];
  all[key] = {at: now, weather};
  for (const old of Object.keys(all).slice(0, -CACHE_PLACES)) delete all[old];
  writeJson(CACHE_KEY, all);
}

// 날씨를 받는 대로 show(weather, {cached})를 부릅니다(지난번 날씨 → 새 날씨, 많으면 세 번). 마지막으로 보여 준 날씨를 돌려주고,
// 아무것도 못 보여 줬을 때만 오류를 던집니다(이미 보여 준 게 있으면 그대로 둠).
// get(query): 서버에 날씨 묻기, currentPosition(): 폰 위치, storage: localStorage 같은 것
export async function watchWeatherWith({place, show, get, currentPosition, storage, now = Date.now}) {
  const readJson = name => { try { return JSON.parse(storage.getItem(name)); } catch { return null; } };
  const writeJson = (name, value) => { try { storage.setItem(name, JSON.stringify(value)); } catch { /* 저장 못 해도 화면은 그림 */ } };
  const key = placeKey(place);
  const saved = (readJson(CACHE_KEY) || {})[key];
  let shown = null;
  let latest = 0; // 늦게 온 옛 요청이 새 날씨를 덮지 않게
  const present = (weather, order, cached = false) => {
    if (order < latest) return;
    latest = order;
    shown = weather;
    show(weather, {cached});
  };
  const fresh = async (query, order) => {
    const weather = await get(query);
    const named = place?.name ? {...weather, place: place.name} : weather;
    remember(readJson, writeJson, key, named, now());
    present(named, order);
    return named;
  };
  if (saved?.weather && now() - saved.at < SHOW_MAX_MS) present(saved.weather, 0, true);
  const recent = Boolean(saved) && now() - saved.at < FRESH_MS;
  let early = null;
  try {
    if (!place?.current) {
      if (recent) return shown;
      if (Number.isFinite(place?.lat) && Number.isFinite(place?.lon)) return await fresh({lat: place.lat.toFixed(2), lon: place.lon.toFixed(2)}, 1);
      return await fresh({region: place?.region || 'seoul-jung'}, 1);
    }
    // 현재 위치: 지난번 위치로 먼저 묻고, 폰이 새 위치를 잡으면 달라졌을 때만 다시
    const last = readJson(POSITION_KEY);
    early = last && !recent ? fresh(last, 1).catch(() => null) : null;
    const spot = fixed(await currentPosition());
    writeJson(POSITION_KEY, spot);
    if (last && last.lat === spot.lat && last.lon === spot.lon) return (early && await early) || shown || await fresh(spot, 2);
    return await fresh(spot, 2);
  } catch (error) {
    if (early) await early; // 위치를 못 잡았어도 지난번 위치의 날씨가 오는 중이면 그것으로
    if (shown) return shown;
    throw error;
  }
}
