import {ApiError} from '../../core/errors.mjs';
import {quickLabel} from './fast-transfer.mjs';
import {orderRoutes, pinsOf} from '../../public/transit/route-pins.js'; // 화면과 같은 경로 즐겨찾기 규칙

// 하루(AI 비서)가 쓰는 대중교통 도구. 하루의 MCP 서버(core/hunbis/mcp.mjs)가 모아서 하루에게 보여줍니다.
// 도구 약속(모든 모듈 공통, AGENTS.md 참고): {name, description, input(JSON Schema), run({args, account, userData})}
// 결과는 사람이 아니라 AI가 읽으므로 필요한 값만 짧게 돌려줍니다.

const KIND = {1: '지하철', 2: '버스', 3: '도보'};
const TRIPS_KEY = 'commute-pilot-trips-v2';

function savedTrips(userData) {
  const trips = userData(TRIPS_KEY);
  return Array.isArray(trips) ? trips : [];
}

function routeText(route) {
  return {
    minutes: route.minutes,
    fare: route.fare,
    transfers: route.transfers,
    walkMinutes: route.walkMinutes,
    ...(route.isPinned ? {favorite: true} : {}),
    steps: route.segments.map(s => (s.type === 3
      ? `도보 ${s.minutes ?? '?'}분`
      : `${KIND[s.type] || '이동'} ${s.lines.slice(0, 3).join('/')}: ${s.start} → ${s.end} (${s.stops ?? '?'}정거장, ${s.minutes ?? '?'}분)${s.quick ? `, 빠른 환승 ${quickLabel(s.quick)}(${s.quick.car}번째 칸${s.quick.door ? ` ${s.quick.door}번째 문` : ''}에서 내리면 갈아타는 곳이 가까움)` : ''}`)),
  };
}

function arrivalText(groups) {
  return groups.map(group => ({
    at: group.start,
    lines: group.items.map(item => ({
      line: item.line || item.label || item.station || '',
      status: item.status,
      next: (item.arrivals || []).slice(0, 2).map(a => [a.message, a.kind, a.destination && `${a.destination} 방면`].filter(Boolean).join(' · ')),
      note: item.message || undefined,
    })),
  }));
}

// 미리 챙기기(core/hunbis/prefetch.mjs) — 순서대로 하나만:
//   ① 출발지·도착지가 있으면('A에서 B까지/로/가는…') 그 두 곳으로 경로를 새로 찾음
//   ② 저장한 길 이름(출근·퇴근…)이 있으면 그 길로 찾음
//   ③ 버스·지하철 같은 말만 있으면 저장한 길 목록
const TRANSIT_WORDS = /버스|지하철|전철|기차|KTX|SRT|대중교통|환승|정류장|정거장|노선|막차|첫차|배차|몇\s?번|타고|타면|갈아타/;
const LEAD_WORDS = new Set(['오늘', '내일', '모레', '지금', '이따', '이따가', '아침', '저녁', '밤', '오전', '오후', '하루', '하루야', '혹시', '그럼', '나', '저', '우리', '제가', '내가', '좀', '빨리']);
const FROM_TO = /(?<!\S)(\S+?(?:\s\S+?){0,3}?)(?:에서|부터)\s+(\S+?(?:\s\S+?){0,3}?)\s*(?:까지|으로|로|가는|가려면|가고|갈|가|방면|행)(?=\s|$|[?!.,])/;
const clean = words => words.split(/\s+/).filter(w => !LEAD_WORDS.has(w)).join(' ').replace(/[?!.,~]/g, '').trim();

export function routePlan({text, userData}) {
  const fromTo = text.match(FROM_TO);
  if (fromTo) {
    const from = clean(fromTo[1]);
    const to = clean(fromTo[2]);
    if (from.length >= 2 && to.length >= 2 && from !== to) return {from, to};
  }
  const trip = savedTrips(userData).find(t => t.name?.length >= 2 && text.includes(t.name));
  return trip ? {trip: trip.name} : null;
}

export function transitTools({findPlace, searchRoutes, liveArrivals}) {
  async function place(text, label) {
    const found = await findPlace(String(text || '').trim());
    if (!found) throw new ApiError(404, `${label} "${text}"을(를) 찾지 못했어요. 더 자세한 장소 이름이나 주소로 다시 물어봐 주세요.`);
    return found;
  }

  return [
    {
      name: 'saved_trips',
      readOnly: true,
      description: '사용자가 하루 대중교통에 저장해 둔 길(예: 출근, 퇴근) 목록을 봅니다.',
      input: {type: 'object', properties: {}, additionalProperties: false},
      prefetch: ({text, userData}) => (TRANSIT_WORDS.test(text) && !routePlan({text, userData}) ? {} : null),
      run: async ({userData}) => ({
        trips: savedTrips(userData).map(t => ({name: t.name, from: t.origin.name, to: t.destination.name, ...(t.via ? {via: t.via.name} : {})})),
      }),
    },
    {
      name: 'routes',
      description: '대중교통 경로를 찾고, 가장 좋은 경로의 승차 지점 실시간 도착정보를 함께 알려줍니다. '
        + '저장한 길에 사용자가 즐겨찾기한 경로가 있으면 그 경로가 best(favorite: true)예요. '
        + '저장한 길 이름(trip)이나 출발지·도착지(from, to: 장소 이름이나 주소)를 주세요. 저장한 길에 경유지가 있으면 그곳을 거치는 경로만, '
        + 'via를 주면 그곳을 거쳐 가는 경로를 찾아요(예: 강남역). 한국 대중교통만 됩니다.',
      input: {
        type: 'object',
        properties: {
          trip: {type: 'string', description: '저장한 길 이름 (예: 출근)'},
          from: {type: 'string', description: '출발지 장소 이름이나 주소'},
          to: {type: 'string', description: '도착지 장소 이름이나 주소'},
          via: {type: 'string', description: '거쳐 갈 곳 (선택, 예: 강남역)'},
        },
        additionalProperties: false,
      },
      prefetch: routePlan,
      run: async ({args, userData}) => {
        let origin;
        let destination;
        let via = null;
        let pins = [];
        if (args.trip) {
          const trip = savedTrips(userData).find(t => t.name === String(args.trip).trim());
          if (!trip) throw new ApiError(404, `저장한 길 "${args.trip}"이(가) 없어요. saved_trips로 이름을 확인하세요.`);
          ({origin, destination} = trip);
          via = trip.via || null;
          pins = pinsOf(trip);
        } else {
          if (!args.from || !args.to) throw new ApiError(400, 'trip 또는 from·to가 필요해요.');
          [origin, destination] = await Promise.all([place(args.from, '출발지'), place(args.to, '도착지')]);
        }
        if (args.via) via = await place(args.via, '경유지');
        const url = new URL('http://haru/');
        url.search = new URLSearchParams({sx: origin.x, sy: origin.y, ex: destination.x, ey: destination.y, ...(via ? {vx: via.x, vy: via.y} : {})}).toString();
        const found = await searchRoutes({url});
        const {fetchedAt} = found;
        // 사용자가 즐겨찾기한 경로가 있으면 그 경로를 best로 (사용자가 늘 타는 길)
        const routes = orderRoutes(found.routes, pins);
        const where = {from: origin.name, to: destination.name, ...(via ? {via: via.name} : {})};
        if (!routes.length) return {...where, routes: [], note: '대중교통 경로가 없어요.'};
        let live;
        try {
          const liveUrl = new URL('http://haru/');
          liveUrl.searchParams.set('route', routes[0].arrivalToken);
          live = arrivalText((await liveArrivals({url: liveUrl})).groups);
        } catch {
          live = '실시간 도착정보를 가져오지 못했어요.';
        }
        return {...where, fetchedAt, best: routeText(routes[0]), bestLiveArrivals: live, others: routes.slice(1, 3).map(routeText)};
      },
    },
  ];
}
