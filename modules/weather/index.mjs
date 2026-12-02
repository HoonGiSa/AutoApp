import {ApiError} from '../../core/errors.mjs';
import {requireEnv} from '../../core/env.mjs';
import {ForecastError, itemsOf, minMaxBase, ncstBase, summarize, todayKst, ultraFcstBase, villageBase} from './forecast.mjs';
import {inKorea, toGrid} from './grid.mjs';
import {REGIONS} from './regions.mjs';

// 날씨 모듈: 기상청 단기예보로 지금 날씨·오늘 최저/최고·강수확률·6시간 예보를 알려줍니다.
// API 주소는 /api/weather/<path> 입니다. 인증키는 KMA_API_KEY (공공데이터포털 '기상청_단기예보 조회서비스' 활용 신청 필요).

const BASE_URL = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/';
const CACHE_MS = 10 * 60 * 1000;
const CACHE_LIMIT = 200;
const KEY_HELP = '기상청 응답을 읽지 못했습니다. 공공데이터포털에서 단기예보 조회서비스 활용 승인과 KMA_API_KEY를 확인하세요.';

export function createWeatherModule({env = process.env, fetchJson, now = () => Date.now()}) {
  const cache = new Map();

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
    url.search = new URLSearchParams({serviceKey: key, pageNo: '1', numOfRows: '1000', dataType: 'JSON', ...base, nx: String(grid.nx), ny: String(grid.ny)});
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
    return summarize({ncst, ultra, village: villageItems, minMax: minMaxItems ?? villageItems, today: todayKst(time)});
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

  async function status() {
    return {kma: Boolean(env.KMA_API_KEY?.trim())};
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
      place = {name: region.name, ...toGrid(region.lat, region.lon)};
    } else {
      const lat = Number(url.searchParams.get('lat'));
      const lon = Number(url.searchParams.get('lon'));
      if (!url.searchParams.get('lat') || !url.searchParams.get('lon') || !Number.isFinite(lat) || !Number.isFinite(lon)) {
        throw new ApiError(400, '지역 또는 위치(lat, lon)가 필요합니다.');
      }
      if (!inKorea(lat, lon)) throw new ApiError(400, '한국 안의 위치만 날씨를 알려줄 수 있어요.');
      place = {name: '현재 위치', ...toGrid(lat, lon)};
    }
    const weather = await cached({nx: place.nx, ny: place.ny});
    return {place: place.name, source: '기상청', ...weather};
  }

  return {
    id: 'weather',
    name: '날씨',
    description: '지금 날씨와 오늘 최저·최고, 강수확률',
    page: '/weather/',
    hue: 'butter',
    icon: '<circle cx="9" cy="9" r="3.5"/><path d="M9 2.5v1.2M3.7 4.4l.9.9M2.5 9h1.2M14.3 4.4l-.9.9"/><path d="M8 20h9a4 4 0 0 0 0-8 5 5 0 0 0-9.6 1.6A3.2 3.2 0 0 0 8 20z"/>',
    widgets: [
      {type: 'today', name: '오늘 날씨', description: '지역 또는 현재 위치의 지금 날씨와 최저·최고'},
    ],
    routes: [
      {method: 'GET', path: 'status', handle: status},
      {method: 'GET', path: 'regions', handle: regions},
      {method: 'GET', path: 'now', handle: current},
    ],
  };
}
