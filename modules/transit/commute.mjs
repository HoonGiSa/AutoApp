import {orderRoutes, pinsOf} from '../../public/transit/route-pins.js';
import {shortLine} from '../../public/transit/line-colors.js';
import {quickLabel} from './fast-transfer.mjs';

// 출퇴근 길 안내 알림: 위치 사건(core/location.mjs)을 보고 코드가 직접 만들어 보냅니다(AI를 거치지 않음 → 빠르고 ChatGPT 사용량 없음).
//   ① 출발: 저장한 길의 출발지 구역에서 leave → "○○번 약 3분 후" (첫 승차 지점 실시간 도착) + 경로 요약
//   ② 환승: 갈아타려고 내리는 정류장·역 구역에 enter(도착) → 다음에 탈 것의 실시간 도착. 이 구역은
//      폰 앱에 넣고(public/settings/location/config.js transferPlaces), 계정에 기억한 sent 항목의 transfer {trip, ride, at}로 알아봄.
// 어떤 경로: 그 길에 즐겨찾기한 경로가 있으면 그것, 없으면 가장 좋은 경로(소요 시간 → 환승 → 도보). 대중교통 화면 맨 위·하루 비서의 답과 같음.
// 상태를 따로 두지 않고 최근 위치 사건 기록만 봄(서버를 다시 켜도 그대로):
//   같은 곳 출발이 30분 안에 또 오면(구역 경계에서 들락날락) 한 번만, 환승 안내는 그 길의 출발지에서 3시간 안에 출발했을 때만(반대 방향·다른 날 지나갈 때는 안 함).
//   늦게 닿은 사건(출발 10분, 환승 5분 넘게)은 이미 지난 도착 정보라 안 보냄.
// 알림 받을 때: 길마다 시간대(prefs.guideTimes[길 id] = {from: '17:00', to: '20:30'}, 없으면 언제나, 자정을 넘는 시간대도 됨)와 평일만(prefs.guideWeekdays).
//   출발한 시각(KST)으로 봄 → 점심에 회사를 나설 때는 안 울림. 환승 안내도 그 출발이 시간대 안이었을 때만.
// 경로는 12시간 저장된 것을 써서(path-cache) 보통 ODsay 호출이 없음. 실시간 도착 정보는 다른 API.

export const TRIPS_KEY = 'commute-pilot-trips-v2';
const WALK = 3;
const KIND = {1: '지하철', 2: '버스'};
const MINUTE = 60_000;
const DEPART_LATE_MS = 10 * MINUTE;
const TRANSFER_LATE_MS = 5 * MINUTE;
const REPEAT_MS = 30 * MINUTE;
const JOURNEY_MS = 3 * 60 * MINUTE;
const TRIPS_PER_PLACE = 2;

const KST = 9 * 60 * MINUTE;
const clock = text => { const m = /^(\d{1,2}):(\d{2})$/.exec(text || ''); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
// 그 길의 안내를 받을 때인지 (at: 출발한 시각)
export function inGuideTime(prefs, trip, at) {
  const local = new Date(at + KST);
  if (prefs?.guideWeekdays === true && [0, 6].includes(local.getUTCDay())) return false;
  const range = prefs?.guideTimes?.[trip.id];
  const from = clock(range?.from);
  const to = clock(range?.to);
  if (from === null || to === null || from === to) return true;
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  return from < to ? minute >= from && minute <= to : minute >= from || minute <= to;
}

export const ridesOf = route => (route?.segments || []).filter(segment => segment.type !== WALK);
// '수도권 7호선' → '지하철 7호선' (화면의 노선 표시와 같은 줄임)
const lineName = ride => `${KIND[ride.type] || ''} ${ride.lines.slice(0, 2).map(shortLine).join('/')}`.trim();

// 승차 지점 하나의 도착 정보 → "5626: 이번 약 3분 후 · 2정류장 전 | 다음 약 9분 후" (노선마다 한 줄)
// '이번·다음'을 붙여 두 대가 따로 보이게 함(쉼표로만 이으면 한 대로 읽힘, 사용자 지적 2026-12-10)
export function arrivalLine(group) {
  const parts = (group?.items || []).map(item => {
    const name = shortLine(item.label || item.line || '');
    const next = (item.arrivals || []).slice(0, 2).map(arrival => arrival.message && `${arrival.message}${arrival.kind === '급행' ? ' [급행]' : ''}`).filter(Boolean);
    if (next.length === 1) return `${name}: ${next[0]}`;
    if (next.length) return `${name}: ${next.map((message, index) => `${index ? '다음' : '이번'} ${message}`).join(' | ')}`;
    return item.status === 'empty' ? `${name}: 도착 정보 없음` : '';
  }).filter(Boolean);
  return parts.slice(0, 3).join('\n');
}

// 갈아타려고 내릴 때 가까운 칸: "빠른 환승 7호선 4-3" (지하철끼리 갈아탈 때만, 없으면 빈 글)
export function quickLine(rides) {
  const spots = rides.filter(ride => ride.quick).map(ride => `${shortLine(ride.lines[0])} ${quickLabel(ride.quick)}`);
  return spots.length ? `빠른 환승 ${spots.join(' · ')}` : '';
}

// "버스 5626 → 지하철 2호선 · 45분 · 환승 1번"
export function routeSummary(route) {
  const rides = ridesOf(route).map(lineName).join(' → ');
  const minutes = route.minutes === null ? '' : ` · ${route.minutes}분`;
  return `${rides}${minutes}${route.transfers ? ` · 환승 ${route.transfers}번` : ''}`;
}

export function createCommute({searchRoutes, liveArrivals, log = console}) {
  // 그 길에서 지금 안내할 경로와 승차 지점별 실시간 도착 정보(못 받으면 빈 목록)
  async function guideRoute(trip) {
    const {origin, destination, via} = trip;
    const url = new URL('http://haru/');
    url.search = new URLSearchParams({sx: origin.x, sy: origin.y, ex: destination.x, ey: destination.y, ...(via ? {vx: via.x, vy: via.y} : {})}).toString();
    const route = orderRoutes((await searchRoutes({url})).routes, pinsOf(trip))[0];
    if (!route) return null;
    let groups = [];
    try {
      const liveUrl = new URL('http://haru/');
      liveUrl.searchParams.set('route', route.arrivalToken);
      groups = (await liveArrivals({url: liveUrl})).groups;
    } catch (error) {
      log.error(`길 안내: 실시간 도착 정보를 못 받음 (${error.message})`);
    }
    return {route, groups};
  }

  const stamp = () => Math.floor(Date.now() / 60_000);

  async function departure(trip) {
    const found = await guideRoute(trip);
    if (!found) return null;
    const first = ridesOf(found.route)[0];
    const arrivals = first ? arrivalLine(found.groups.find(group => group.start === first.start)) : '';
    const where = first ? `${first.start} ` : '';
    return {
      title: `${trip.name} · ${trip.origin.name} → ${trip.destination.name}`,
      body: [arrivals ? `${where}${arrivals}` : (first ? `${where}도착 정보를 못 받았어요` : ''), routeSummary(found.route), quickLine(ridesOf(found.route))].filter(Boolean).join('\n'),
      url: '/transit/',
      // 꼬리표에 시각(분)을 넣음: 같은 꼬리표면 폰에 남아 있던 지난 알림이 소리 없이 내용만 바뀜(2026-12-10 퇴근 때 못 봄)
      tag: `haru-commute-${trip.id}-${stamp()}`,
    };
  }

  async function transfer(trip, mark) {
    const found = await guideRoute(trip);
    const next = found && ridesOf(found.route)[mark.ride];
    // 구역을 만들 때의 경로와 지금 안내할 경로가 다르면(즐겨찾기가 없어 추천이 바뀐 경우) 엉뚱한 안내가 되므로 안 보냄
    if (!next || next.start !== mark.at) return null;
    const arrivals = arrivalLine(found.groups.find(group => group.start === next.start));
    return {
      title: `환승 · ${next.start}`,
      body: [arrivals || '도착 정보를 못 받았어요', `${lineName(next)} → ${next.end}`, quickLine([next])].filter(Boolean).join('\n'),
      url: '/transit/',
      tag: `haru-commute-${trip.id}-${mark.ride}-${stamp()}`,
    };
  }

  // event: {kind, place, at}, trips: 저장한 길, prefs: 계정의 위치 설정({guide, sent}), recent: 최근 사건(방금 것 포함), receivedAt
  // → 보낼 알림 목록
  async function notices({event, trips, prefs, recent, receivedAt}) {
    if (prefs?.guide !== true || !event.place || !Array.isArray(trips)) return [];
    const late = receivedAt - event.at;
    const earlier = (kind, place, withinMs) => recent.some(other =>
      other.kind === kind && other.place === place && other.at < event.at && event.at - other.at <= withinMs);

    if (event.kind === 'leave') {
      if (late > DEPART_LATE_MS || earlier('leave', event.place, REPEAT_MS)) return [];
      const from = trips.filter(trip => trip?.origin?.name === event.place && inGuideTime(prefs, trip, event.at)).slice(0, TRIPS_PER_PLACE);
      return (await Promise.all(from.map(departure))).filter(Boolean);
    }
    if (event.kind === 'enter') {
      const mark = (Array.isArray(prefs.sent) ? prefs.sent : []).find(item => item?.name === event.place && item.transfer)?.transfer;
      const trip = mark && trips.find(item => item?.id === mark.trip);
      if (!trip || late > TRANSFER_LATE_MS || earlier('enter', event.place, REPEAT_MS)) return [];
      const left = recent.filter(other => other.kind === 'leave' && other.place === trip.origin.name && other.at < event.at && event.at - other.at <= JOURNEY_MS)
        .sort((a, b) => b.at - a.at)[0];
      if (!left || !inGuideTime(prefs, trip, left.at)) return []; // 이 길로 가는 중이 아니거나 안내 시간대 밖에 나선 길
      const notice = await transfer(trip, mark);
      return notice ? [notice] : [];
    }
    return [];
  }

  return {notices, departure, transfer};
}
