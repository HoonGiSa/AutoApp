import {readFile} from 'node:fs/promises';
import {ApiError} from '../../core/errors.mjs';
import {requireEnv} from '../../core/env.mjs';
import {findPlace, searchPlaces} from '../../core/places.mjs';
import {arrivalTargets, createArrivalService} from './arrivals.mjs';
import {odsayError} from './odsay-errors.mjs';
import {createRouteTokens} from './route-token.mjs';
import {summarizeRoutes} from './routes.mjs';
import {transitTools} from './tools.mjs';
import {combinePaths, TOO_CLOSE_CODE, walkingPath} from './via.mjs';

// 대중교통 모듈: 장소 검색, 경로 검색, 승차 지점 실시간 도착정보.
// API 주소는 /api/transit/<path> 입니다.

const LOCAL_SETTINGS = new URL('../../local-settings.json', import.meta.url);
const EMPTY_PRESET = {name: '출근', origin: '', destination: ''};

const PATH_CACHE_MS = 3 * 60 * 1000;
const PATH_CACHE_LIMIT = 200;

export function createTransitModule({env = process.env, fetchJson, now = () => Date.now()}) {
  const arrivals = createArrivalService({env, fetchJson});

  // 경로 토큰은 별도 비밀값이 없으면 ODsay 서버 키에서 용도를 구분해 서명합니다.
  function routeTokens() {
    return createRouteTokens({secret: env.ROUTE_TOKEN_SECRET || requireEnv('ODSAY_API_KEY', env)});
  }

  // 경로마다 실시간 조회용 서명 토큰을 붙여서 요약합니다.
  function routeResult(paths) {
    const codec = routeTokens();
    const tokens = paths.map(path => codec.issue(
      (path.subPath || [])
        .map((segment, index) => ({
          index,
          start: segment.startName,
          end: segment.endName,
          type: segment.trafficType,
          items: arrivalTargets(segment),
        }))
        .filter(group => group.type !== 3),
    ));
    return {routes: summarizeRoutes(paths, tokens), fetchedAt: new Date().toISOString()};
  }

  async function status() {
    return {
      kakao: Boolean(env.KAKAO_REST_API_KEY),
      odsay: Boolean(env.ODSAY_API_KEY),
    };
  }

  async function preset() {
    try {
      return JSON.parse(await readFile(LOCAL_SETTINGS, 'utf8'));
    } catch {
      return EMPTY_PRESET;
    }
  }

  // 장소 검색은 공통 core/places.mjs를 씁니다 (날씨 지역 검색과 같은 코드).
  async function places({url}) {
    const kind = url.searchParams.get('kind') === 'address' ? 'address' : 'keyword';
    return {places: await searchPlaces({query: url.searchParams.get('q'), kind, env, fetchJson})};
  }

  // ODsay는 하루 호출 수 한도가 있습니다(넘으면 429, 2026-12-08 한 번 다 씀).
  // 같은 구간은 PATH_CACHE_MS 동안 받은 경로를 다시 씁니다: 홈 위젯·화면 새로 열기·하루 질문이 겹쳐도 한 번만 부름.
  // 받는 중인 요청(promise)을 저장해 동시에 온 같은 검색도 이어받고, 실패는 저장하지 않습니다.
  // 토큰·fetchedAt은 routeResult가 매번 새로 만듭니다.
  const pathCache = new Map();
  const usage = {day: '', count: 0};
  function countCall() {
    const day = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); // KST 날짜
    if (usage.day !== day) Object.assign(usage, {day, count: 0});
    usage.count++;
    if (usage.count % 100 === 0) console.log(`ODsay 호출: 오늘 ${usage.count}회`);
  }

  // 서버가 ODsay 서버 키(IP 인증)로 경로를 검색합니다. allowWalk: 700m 안이라 경로가 없으면 걷기 구간으로.
  function odsayPaths(from, to, {allowWalk = false} = {}) {
    const key = `${from.x},${from.y}>${to.x},${to.y}${allowWalk ? ' walk' : ''}`;
    const cached = pathCache.get(key);
    if (cached && now() - cached.time < PATH_CACHE_MS) return cached.promise;
    const promise = fetchPaths(from, to, allowWalk);
    if (pathCache.size >= PATH_CACHE_LIMIT) pathCache.delete(pathCache.keys().next().value);
    pathCache.set(key, {time: now(), promise});
    promise.catch(() => pathCache.delete(key));
    return promise;
  }

  async function fetchPaths(from, to, allowWalk) {
    const endpoint = new URL('https://api.odsay.com/v1/api/searchPubTransPathT');
    endpoint.search = new URLSearchParams({SX: from.x, SY: from.y, EX: to.x, EY: to.y, apiKey: requireEnv('ODSAY_API_KEY', env)}).toString();
    countCall();
    const data = await fetchJson(endpoint);
    const failure = odsayError(data);
    if (failure) {
      if (allowWalk && failure.code === TOO_CLOSE_CODE) return [walkingPath(from, to)];
      console.warn('Route provider rejected request', JSON.stringify({code: failure.code, reason: failure.reason, today: usage.count}));
      throw new ApiError(502, failure.message);
    }
    return data.result?.path || [];
  }

  // 경유지(vx·vy)가 있으면 앞·뒤 구간을 따로 찾아 이어 붙입니다 (via.mjs).
  async function searchRoutes({url}) {
    const point = (x, y) => ({x: coordinate(url.searchParams.get(x), -180, 180), y: coordinate(url.searchParams.get(y), -90, 90)});
    const origin = point('sx', 'sy');
    const destination = point('ex', 'ey');
    if (!url.searchParams.has('vx') && !url.searchParams.has('vy')) return routeResult(await odsayPaths(origin, destination));
    const via = point('vx', 'vy');
    const [first, second] = await Promise.all([odsayPaths(origin, via, {allowWalk: true}), odsayPaths(via, destination, {allowWalk: true})]);
    return routeResult(combinePaths(first, second));
  }

  async function liveArrivals({url}) {
    const targets = routeTokens().read(url.searchParams.get('route'));
    if (!targets) throw new ApiError(410, '경로 조회가 만료되었거나 유효하지 않습니다. 경로 찾기를 다시 눌러주세요.');
    const groups = await Promise.all(targets.map(async group => ({
      ...group,
      items: await Promise.all(group.items.map(target => arrivals.get(target))),
    })));
    return {groups, checkedAt: new Date().toISOString()};
  }

  return {
    id: 'transit',
    name: '대중교통',
    description: '경로 비교와 승차 지점 실시간 도착정보',
    page: '/transit/',
    hue: 'sky', // 기능 색 (peach·mint·sky·lavender·butter·rose 중 하나)
    // 기능 아이콘: 24×24 SVG 안쪽 그림. 화면이 테두리(<svg>)를 씌웁니다.
    icon: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14"/><circle cx="9" cy="14" r=".6" fill="currentColor"/><circle cx="15" cy="14" r=".6" fill="currentColor"/><path d="m8 21 2-4M16 21l-2-4"/>',
    widgets: [
      {type: 'commute', name: '저장경로', description: '저장한 길의 최적 경로와 승차 지점 실시간 도착정보'},
      {type: 'shortcuts', name: '자주 가는 길', description: '저장한 길을 한 번에 조회하는 바로가기'},
    ],
    // 하루(AI 비서) 도구: modules/transit/tools.mjs
    tools: transitTools({findPlace: query => findPlace(query, {env, fetchJson}), searchRoutes, liveArrivals}),
    routes: [
      {method: 'GET', path: 'status', handle: status},
      {method: 'GET', path: 'preset', handle: preset},
      {method: 'GET', path: 'places', handle: places},
      {method: 'GET', path: 'routes', handle: searchRoutes},
      {method: 'GET', path: 'arrivals', handle: liveArrivals},
    ],
  };
}

function coordinate(value, min, max) {
  const number = Number(value);
  if (value === null || value.trim() === '' || !Number.isFinite(number) || number < min || number > max) {
    throw new ApiError(400, '선택한 장소의 좌표가 올바르지 않습니다.');
  }
  return number;
}
