// ODsay 경로 목록을 화면용 요약으로 바꾸고 추천 순서로 정렬합니다.
// 정렬: 예상 소요시간 → 환승 횟수 → 도보시간. 첫 경로에 '최적'을 표시합니다.
// 실시간 대기시간은 반영하지 않습니다.

import {markFastTransfers} from './fast-transfer.mjs';

const WALK = 3;
const BUS = 2;
const SUBWAY = 1;

const nonnegative = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

export function summarizeRoutes(paths, tokens) {
  const routes = paths.map((path, index) => {
    const segments = (path.subPath || []).map(s => ({
      type: s.trafficType,
      minutes: nonnegative(s.sectionTime),
      start: s.startName,
      end: s.endName,
      stops: s.stationCount,
      lines: (s.lane || []).map(lane => lane.name || lane.busNo).filter(Boolean),
      stations: s.passStopList?.stations || [],
    }));
    markFastTransfers(segments); // 지하철끼리 갈아타는 구간에 빠른 환승 위치(quick)

    // 처음·마지막 도보와 환승 도보를 모두 더합니다.
    // 시간 정보가 빠진 도보 구간이 있으면 부분 합 대신 ODsay가 준 전체 도보시간을 씁니다.
    const walks = segments.filter(s => s.type === WALK);
    const walkMinutes = walks.every(s => s.minutes !== null)
      ? walks.reduce((sum, s) => sum + s.minutes, 0)
      : nonnegative(path.info?.totalWalkTime);

    // 대체 노선(lane)이 여러 개여도 탑승 구간 하나는 1회로 셉니다.
    const busCount = segments.filter(s => s.type === BUS).length;
    const subwayCount = segments.filter(s => s.type === SUBWAY).length;

    return {
      id: index,
      arrivalToken: tokens[index],
      minutes: nonnegative(path.info?.totalTime),
      fare: nonnegative(path.info?.payment),
      walkMinutes,
      busCount,
      subwayCount,
      transfers: Math.max(0, busCount + subwayCount - 1),
      segments,
    };
  });

  const rank = value => (value === null ? Infinity : value);
  routes.sort((a, b) =>
    (rank(a.minutes) - rank(b.minutes))
    || (a.transfers - b.transfers)
    || (rank(a.walkMinutes) - rank(b.walkMinutes))
    || (a.id - b.id));

  return routes.map((route, index) => ({...route, isOptimal: index === 0 && route.minutes !== null}));
}
