// 경로 즐겨찾기: 저장한 길에서 고른 경로를 다음 조회 때 맨 위에 보여줍니다.
// 경로는 조회할 때마다 새로 받으므로, 타는 구간(종류·승차·하차 지점)으로 같은 경로인지 알아봅니다.
// 버스 번호 목록은 시간대마다 달라질 수 있어 비교에 넣지 않습니다.
// 화면(app.js·widgets.js)과 하루 도구(modules/transit/tools.mjs)가 함께 쓰므로 다른 파일을 불러오지 않습니다.

const WALK = 3;
export const MAX_PINS = 5; // 길 하나에 즐겨찾기할 수 있는 경로 수
const MAX_KEY_LENGTH = 400;

export function routeKey(route) {
  return (route.segments || [])
    .filter(s => s.type !== WALK)
    .map(s => `${s.type}:${s.start}>${s.end}`)
    .join('|');
}

export const validPinKey = key => typeof key === 'string' && key.length > 0 && key.length <= MAX_KEY_LENGTH;

// 저장된 값이 이상해도 길 목록이 안 열리는 일이 없도록, 맞는 값만 골라 씁니다.
export const pinsOf = trip => (Array.isArray(trip?.pinnedRoutes) ? trip.pinnedRoutes.filter(validPinKey).slice(0, MAX_PINS) : []);

// 즐겨찾기한 경로를 앞으로 (즐겨찾기 안에서도, 나머지 안에서도 원래 추천 순서 유지)
export function orderRoutes(routes, pins) {
  const pinned = new Set(pins);
  const marked = routes.map(route => ({...route, isPinned: pinned.has(routeKey(route))}));
  return [...marked.filter(r => r.isPinned), ...marked.filter(r => !r.isPinned)];
}
