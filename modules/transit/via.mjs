// 경유지 경로: '출발 → 경유지'와 '경유지 → 도착'을 따로 찾아 이어 붙입니다.
// ODsay는 한 번에 20개 안쪽의 경로만 골라 주므로, 환승이 많은 익숙한 길(예: 7호선 → 2호선 → 강남역 → 마을버스)이
// 빠질 때가 있습니다. 경유지를 주면 그 길을 확실히 포함해 찾습니다.
//
// - 앞 구간·뒷 구간 각각 빠른 순 LEG_LIMIT개를 서로 짝지어(최대 25개) 총 소요시간이 짧은 순으로 COMBINED_LIMIT개까지 씁니다.
//   짝짓기만 하면 같은 앞 구간이 카드마다 되풀이되어 목록이 거의 같은 그림이 되므로(2026-12-08 사용자 지적),
//   같은 앞 구간은 FIRST_REPEAT번, 같은 뒷 구간은 SECOND_REPEAT번까지만 씁니다. 가장 빠른 조합은 늘 맨 앞.
//   타는 구간이 같고 걷는 길만 다른 경로는 한 구간 안에서 빠른 것 하나만 남깁니다.
// - 경유지에서 내리며 걷는 길과 다시 타러 걷는 길은 하나의 '환승하러 이동'으로 합칩니다.
// - 요금은 환승 할인이 있어 두 구간을 더하면 틀리므로 비워 둡니다(화면에 안 보임).
// - 두 곳이 700m 안이면 ODsay가 경로 대신 오류(-98)를 주므로, 그 구간은 걷기로 계산합니다(walkingPath).

const WALK = 3;
export const LEG_LIMIT = 5;
export const COMBINED_LIMIT = 10;
export const FIRST_REPEAT = 2;
export const SECOND_REPEAT = 3;
export const TOO_CLOSE_CODE = '-98';
const WALK_METERS_PER_MINUTE = 67; // 시속 4km
const DETOUR = 1.3; // 직선거리보다 실제 걷는 길이 긴 정도

const valid = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
const add = (a, b) => (valid(a) === null || valid(b) === null ? null : a + b);

// 타는 구간(종류·승차·하차)이 같으면 화면에서 같은 경로로 보입니다.
const rideKey = path => (path.subPath || []).filter(s => s.trafficType !== WALK).map(s => `${s.trafficType}:${s.startName}>${s.endName}`).join('|');

function fastest(paths) {
  const time = path => valid(path.info?.totalTime) ?? Infinity;
  const seen = new Set();
  return [...paths].sort((a, b) => time(a) - time(b)).filter(path => {
    const key = rideKey(path);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, LEG_LIMIT);
}

// 두 경로를 하나로: 맞닿은 도보 두 구간은 합칩니다.
export function joinPaths(first, second) {
  const a = first.subPath || [];
  const b = second.subPath || [];
  const last = a.at(-1);
  const next = b[0];
  const subPath = last?.trafficType === WALK && next?.trafficType === WALK
    ? [...a.slice(0, -1), {...last, sectionTime: add(last.sectionTime, next.sectionTime), distance: add(last.distance, next.distance)}, ...b.slice(1)]
    : [...a, ...b];
  return {
    info: {
      totalTime: add(first.info?.totalTime, second.info?.totalTime),
      totalWalkTime: add(first.info?.totalWalkTime, second.info?.totalWalkTime),
      payment: null,
    },
    subPath,
  };
}

export function combinePaths(firstPaths, secondPaths) {
  const pairs = [];
  fastest(firstPaths).forEach((first, i) => fastest(secondPaths).forEach((second, j) => pairs.push({i, j, path: joinPaths(first, second)})));
  const time = pair => pair.path.info.totalTime ?? Infinity;
  const used = {first: new Map(), second: new Map()};
  const count = (map, key) => map.get(key) || 0;
  const picked = [];
  for (const pair of pairs.sort((x, y) => time(x) - time(y))) {
    if (picked.length >= COMBINED_LIMIT) break;
    if (count(used.first, pair.i) >= FIRST_REPEAT || count(used.second, pair.j) >= SECOND_REPEAT) continue;
    used.first.set(pair.i, count(used.first, pair.i) + 1);
    used.second.set(pair.j, count(used.second, pair.j) + 1);
    picked.push(pair.path);
  }
  return picked;
}

// 직선거리(m): 좌표는 경도(x)·위도(y)
export function distanceMeters(from, to) {
  const rad = Math.PI / 180;
  const dy = (to.y - from.y) * rad;
  const dx = (to.x - from.x) * rad * Math.cos(((from.y + to.y) / 2) * rad);
  return Math.round(6371000 * Math.hypot(dx, dy));
}

// 700m 안이라 걸어가는 구간
export function walkingPath(from, to) {
  const distance = Math.round(distanceMeters(from, to) * DETOUR);
  const minutes = Math.max(1, Math.round(distance / WALK_METERS_PER_MINUTE));
  return {info: {totalTime: minutes, totalWalkTime: minutes, payment: 0}, subPath: [{trafficType: WALK, sectionTime: minutes, distance}]};
}
