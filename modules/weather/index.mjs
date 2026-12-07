import {ApiError} from '../../core/errors.mjs';
import {requireEnv} from '../../core/env.mjs';
import {findPlace, searchPlaces} from '../../core/places.mjs';
import {createAirService} from './air.mjs';
import {createPastService, nearestStation} from './past.mjs';
import {ForecastError, itemsOf, minMaxBase, ncstBase, nextHourKey, summarize, todayKst, ultraFcstBase, villageBase} from './forecast.mjs';
import {inKorea, toGrid} from './grid.mjs';
import {LAND_CAPITAL, midBase, nearestCity, parseMid, previousRelease} from './mid.mjs';
import {REGIONS} from './regions.mjs';
import {sunTimes} from './sun.mjs';
import {createUvService} from './uv.mjs';
import {weatherTools} from './tools.mjs';

// 날씨 모듈: 지금 날씨, 오늘 최저/최고, 약 하루치 시간별 예보, 10일 주간예보, 일출·일몰, 미세먼지, 자외선.
// API 주소는 /api/weather/<path> 입니다. 인증키는 KMA_API_KEY 하나(공공데이터포털 인증키)를 함께 씁니다.
// 공공데이터포털에서 서비스마다 활용 신청이 필요합니다:
//   필수  기상청_단기예보 조회서비스                       (지금·시간별·3일)
//   선택  기상청_중기예보 조회서비스                       (4~10일 뒤)
//   선택  한국환경공단_에어코리아_대기오염정보 + 측정소정보 (미세먼지)
//   선택  기상청_생활기상지수 조회서비스                   (자외선, 지역 코드는 카카오 KAKAO_REST_API_KEY로 찾음)
//   선택  기상청_지상(종관, ASOS) 일자료 조회서비스         (지난 날씨, 하루 도구 weather_past만 씀 — 날씨 화면엔 안 보임)
// 선택 서비스가 승인 전이면 그 칸만 안내 문구를 보여주고 나머지는 그대로 동작합니다.

const BASE_URL = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/';
const MID_URL = 'https://apis.data.go.kr/1360000/MidFcstInfoService/';
const MID_CACHE_MS = 60 * 60 * 1000;
const CACHE_MS = 10 * 60 * 1000;
const CACHE_LIMIT = 200;
const KEY_HELP = '기상청 응답을 읽지 못했습니다. 공공데이터포털에서 단기예보 조회서비스 활용 승인과 KMA_API_KEY를 확인하세요.';

export function createWeatherModule({env = process.env, fetchJson, now = () => Date.now()}) {
  const cache = new Map();
  const midCache = new Map();
  const air = createAirService({fetchJson, now});
  const uv = createUvService({fetchJson, now});
  const pastService = createPastService({fetchJson, now});

  function decodeKey(key) {
    try {
      return decodeURIComponent(key);
    } catch {
      return key;
    }
  }

  function serviceKey() {
    const key = requireEnv('KMA_API_KEY', env);
    try {
      return decodeURIComponent(key); // 공공데이터포털의 인코딩된 키도 받습니다.
    } catch {
      return key;
    }
  }

  async function call(operation, base, grid, key) {
    const url = new URL(operation, BASE_URL);
    // 단기예보는 약 3일 × 시간 × 항목 12개라 넉넉히 받습니다.
    url.search = new URLSearchParams({serviceKey: key, pageNo: '1', numOfRows: '1500', dataType: 'JSON', ...base, nx: String(grid.nx), ny: String(grid.ny)});
    try {
      return itemsOf(await fetchJson(url));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // 인증 오류 때 기상청은 XML을 돌려줍니다. 주소에 키가 있으므로 원본 내용은 담지 않습니다.
      throw new ApiError(502, error instanceof ForecastError ? `${error.message}. ${KEY_HELP}` : KEY_HELP);
    }
  }

  async function forecast(grid) {
    const key = serviceKey();
    const time = now();
    const village = villageBase(time);
    const minMax = minMaxBase(time);
    const sameBase = village.base_date === minMax.base_date && village.base_time === minMax.base_time;
    const [ncst, ultra, villageItems, minMaxItems] = await Promise.all([
      call('getUltraSrtNcst', ncstBase(time), grid, key),
      call('getUltraSrtFcst', ultraFcstBase(time), grid, key),
      call('getVilageFcst', village, grid, key),
      sameBase ? null : call('getVilageFcst', minMax, grid, key),
    ]);
    return summarize({ncst, ultra, village: villageItems, minMax: minMaxItems ?? villageItems, today: todayKst(time), nextHour: nextHourKey(time)});
  }

  // 같은 격자는 10분 동안 같은 결과를 씁니다 (호출 한도 절약).
  function cached(grid) {
    const id = `${grid.nx},${grid.ny}`;
    const previous = cache.get(id);
    if (previous && now() - previous.time < CACHE_MS) return previous.promise;
    const promise = forecast(grid);
    promise.catch(() => cache.delete(id)); // 실패한 결과는 다시 시도할 수 있게 지웁니다.
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cache.set(id, {time: now(), promise});
    return promise;
  }

  // ── 주간예보 (중기예보, 4~10일 뒤) ── 도시별 1시간 캐시
  async function midCall(operation, regId, tmFc, key) {
    const url = new URL(operation, MID_URL);
    url.search = new URLSearchParams({serviceKey: key, pageNo: '1', numOfRows: '10', dataType: 'JSON', regId, tmFc});
    const data = await fetchJson(url);
    const item = itemsOf(data)[0];
    // 자료가 없으면 원인을 알 수 있게 결과 코드를 남깁니다 (예: 03 자료 없음).
    if (!item && operation === 'getMidLandFcst') throw new Error(`중기예보 자료 없음 (코드 ${String(data?.response?.header?.resultCode ?? '').replace(/\D/g, '') || '미상'}, ${regId} ${tmFc})`);
    return item || null;
  }

  function midForecast(lat, lon) {
    const city = nearestCity(lat, lon);
    const tmFc = midBase(now());
    const id = `${city.code}|${tmFc}`;
    const previous = midCache.get(id);
    if (previous && now() - previous.time < MID_CACHE_MS) return previous.promise;
    const key = serviceKey();
    const load = async release => {
      const [land, ta] = await Promise.all([midCall('getMidLandFcst', city.land, release, key), midCall('getMidTa', city.code, release, key)]);
      // 도시 기온 코드가 맞지 않으면 권역 대표 도시로 다시 묻습니다.
      const temps = ta || await midCall('getMidTa', LAND_CAPITAL[city.land], release, key);
      if (!land) throw new Error('no mid data');
      return parseMid(land, temps || {}, release);
    };
    const promise = (async () => {
      try {
        return await load(tmFc);
      } catch (error) {
        // 최신 18시 발표에 자료가 없으면(코드 03, 발표 지연 등) 전날 18시 발표로 한 번 더 묻습니다.
        if (!/코드 03/.test(error?.message || '')) throw error;
        try {
          return await load(previousRelease(tmFc));
        } catch (retry) {
          retry.detail = `${city.land}·${city.code}, ${tmFc}·${previousRelease(tmFc)} 발표`; // 원인 문구에 지역 코드·발표 시각
          throw retry;
        }
      }
    })();
    promise.catch(() => midCache.delete(id));
    if (midCache.size >= 100) midCache.delete(midCache.keys().next().value);
    midCache.set(id, {time: now(), promise});
    return promise;
  }

  // 선택 서비스는 실패해도 전체 날씨는 보여주고, 그 칸에만 안내 문구를 둡니다.
  // 실패 원인을 사람이 읽을 수 있게 바꿉니다 (인증키·주소는 담지 않음).
  //   공공데이터포털은 키가 그 서비스에 등록되지 않았으면 JSON 대신 XML 오류를 돌려줍니다 → 승인 반영 대기로 안내
  const reason = error => {
    if (error instanceof SyntaxError) return '인증키가 이 서비스에 아직 등록되지 않았어요 (승인 후 반영까지 1~2시간 걸릴 수 있어요)';
    const status = /\((\d{3})\)/.exec(error?.message || '')?.[1];
    if (error instanceof ApiError && status) return `외부 서비스가 요청을 거절했어요 (${status})`;
    const code = /코드 (\d+)/.exec(error?.message || '')?.[1];
    if (code) return `응답 오류 (코드 ${code})`;
    if (/no (data|mid data|station)/.test(error?.message || '')) return '이 지역 자료가 아직 없어요';
    return '응답을 받지 못했어요';
  };
  const soft = (promise, message) => promise.then(value => value, error => ({unavailable: `${message} · 원인: ${error?.step ? `${error.step} – ` : ''}${reason(error)}`}));

  async function status() {
    return {kma: Boolean(env.KMA_API_KEY?.trim())};
  }

  // 지역 검색: 동네·주소로 먼저 찾고, 결과가 적으면 장소 이름으로도 찾습니다. (KAKAO_REST_API_KEY 사용)
  // 사용자가 고른 지역은 화면(이 기기)에 저장하고, 날씨는 좌표로 조회합니다.
  async function places({url}) {
    const query = url.searchParams.get('q');
    const found = await searchPlaces({query, kind: 'address', size: 8, env, fetchJson});
    if (found.length < 3) found.push(...await searchPlaces({query, kind: 'keyword', size: 8, env, fetchJson}));
    const seen = new Set();
    return {
      places: found
        .map(p => ({name: p.name, address: p.address, lat: Math.round(Number(p.y) * 1e4) / 1e4, lon: Math.round(Number(p.x) * 1e4) / 1e4}))
        .filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon) && inKorea(p.lat, p.lon))
        .filter(p => {
          const key = `${p.name}|${p.address}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 10),
    };
  }

  async function regions() {
    return {regions: REGIONS.map(({id, name}) => ({id, name}))};
  }

  // ?region=<지역 id> 또는 ?lat=&lon= (현재 위치)
  async function current({url}) {
    const regionId = url.searchParams.get('region');
    let place;
    if (regionId) {
      const region = REGIONS.find(r => r.id === regionId);
      if (!region) throw new ApiError(400, '알 수 없는 지역입니다.');
      place = {name: region.name, lat: region.lat, lon: region.lon, ...toGrid(region.lat, region.lon)};
    } else {
      const lat = Number(url.searchParams.get('lat'));
      const lon = Number(url.searchParams.get('lon'));
      if (!url.searchParams.get('lat') || !url.searchParams.get('lon') || !Number.isFinite(lat) || !Number.isFinite(lon)) {
        throw new ApiError(400, '지역 또는 위치(lat, lon)가 필요합니다.');
      }
      if (!inKorea(lat, lon)) throw new ApiError(400, '한국 안의 위치만 날씨를 알려줄 수 있어요.');
      place = {name: '현재 위치', lat, lon, ...toGrid(lat, lon)};
    }
    const kakaoKey = env.KAKAO_REST_API_KEY?.trim();
    const airKey = (env.AIRKOREA_API_KEY || env.KMA_API_KEY || '').trim();
    const [weather, mid, airInfo, uvInfo] = await Promise.all([
      cached({nx: place.nx, ny: place.ny}),
      midForecast(place.lat, place.lon).catch(error => ({failed: `${reason(error)}${error?.detail ? ` (${error.detail})` : ''}`})),
      soft(air.measure(decodeKey(airKey), place.lat, place.lon), '미세먼지는 에어코리아 대기오염정보·측정소정보 서비스 활용 신청 후 보여요.'),
      kakaoKey
        ? soft(uv.index(serviceKey(), kakaoKey, place.lat, place.lon), '자외선은 기상청 생활기상지수 서비스 활용 신청 후 보여요.')
        : {unavailable: '자외선 지역 확인에 KAKAO_REST_API_KEY가 필요해요.'},
    ]);
    // 주간예보: 단기예보가 있는 날(오늘~3일 뒤) + 중기예보(그 뒤 ~10일)
    const midDays = Array.isArray(mid) ? mid : [];
    const known = new Set(weather.daily.map(day => day.date));
    const daily = [...weather.daily, ...midDays.filter(day => !known.has(day.date))].slice(0, 10);
    const today = weather.daily[0]?.date ?? new Date(now() + 9 * 3600e3).toISOString().slice(0, 10);
    return {
      place: place.name,
      source: '기상청',
      ...weather,
      daily,
      weeklyNote: Array.isArray(mid) ? null : `나머지 날은 기상청 중기예보로 채워요 · 원인: ${mid.failed}`,
      sun: sunTimes(place.lat, place.lon, today),
      air: airInfo,
      uv: uvInfo,
    };
  }

  return {
    id: 'weather',
    name: '날씨',
    description: '시간별·주간 예보, 미세먼지·자외선·일출일몰',
    page: '/weather/',
    hue: 'butter',
    icon: '<circle cx="9" cy="9" r="3.5"/><path d="M9 2.5v1.2M3.7 4.4l.9.9M2.5 9h1.2M14.3 4.4l-.9.9"/><path d="M8 20h9a4 4 0 0 0 0-8 5 5 0 0 0-9.6 1.6A3.2 3.2 0 0 0 8 20z"/>',
    widgets: [
      {type: 'today', name: '오늘 날씨', description: '지역 또는 현재 위치의 지금 날씨와 최저·최고'},
    ],
    // 하루(AI 비서) 도구: modules/weather/tools.mjs
    tools: weatherTools({
      findPlace: query => findPlace(query, {env, fetchJson}), current, now,
      past: async ({lat, lon, from, to}) => {
        const station = nearestStation(lat, lon);
        return {station: `${station.name} 관측소 (약 ${station.km}km)`, days: await pastService.days(serviceKey(), station.id, from, to)};
      },
    }),
    routes: [
      {method: 'GET', path: 'status', handle: status},
      {method: 'GET', path: 'regions', handle: regions},
      {method: 'GET', path: 'places', handle: places},
      {method: 'GET', path: 'now', handle: current},
    ],
  };
}
