// 경로 요약을 그리는 공통 조각. 대중교통 화면과 홈 위젯이 함께 씁니다.
import {lineColor, shortLine} from '/transit/line-colors.js';

export const WALK = 3;
export const SUBWAY = 1;

export function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function colored(element, color) {
  if (color) element.style.setProperty('--line-color', color);
  return element;
}

// 빠른 환승 위치: "4-3" (4번째 칸 3번째 문), 문을 모르면 "4번째 칸" (서버 modules/transit/fast-transfer.mjs와 같은 표기)
export const quickLabel = quick => (quick.door ? `${quick.car}-${quick.door}` : `${quick.car}번째 칸`);

export const minutesText = value => (typeof value === 'number' && value >= 0 ? `${value}분` : '시간 정보 없음');
export const clock = date => date.toLocaleTimeString('ko-KR', {hour: 'numeric', minute: '2-digit'});

// "54분  오후 3:31 도착"
export function durationLine(route, fetchedAt) {
  const top = el('div', 'route-top');
  if (route.isPinned) top.append(el('span', 'best pinned', '즐겨찾기'));
  if (route.isOptimal) top.append(el('span', 'best', '최적'));
  const minutes = el('strong', 'minutes');
  if (typeof route.minutes === 'number') {
    minutes.append(String(route.minutes), el('small', '', '분'));
    top.append(minutes, el('span', 'eta', clock(new Date(fetchedAt.getTime() + route.minutes * 60000)) + ' 도착'));
  } else {
    minutes.textContent = '시간 정보 없음';
    top.append(minutes);
  }
  return top;
}

// "환승 1회 · 도보 12분 · 1,650원"
export function metaLine(route) {
  return el('div', 'route-meta', [
    route.transfers ? `환승 ${route.transfers}회` : '환승 없음',
    `도보 ${minutesText(route.walkMinutes)}`,
    route.fare != null ? `${route.fare.toLocaleString('ko-KR')}원` : null,
  ].filter(Boolean).join(' · '));
}

// 탈 노선 이름표: 같은 정류장에서 탈 수 있는 버스가 여럿이면 '040 외 1' (막대와 칩이 같이 씀)
export const lineLabel = segment => shortLine(segment.lines[0]) + (segment.lines.length > 1 ? ` 외 ${segment.lines.length - 1}` : '');

// 구간 막대: 구간 시간에 비례한 길이로 도보·버스·지하철을 노선 색으로 보여줍니다.
export function segmentBar(route) {
  const bar = el('div', 'segbar');
  bar.setAttribute('aria-hidden', 'true');
  for (const s of route.segments) {
    if (s.type === WALK && !s.minutes) continue;
    const seg = el('span', s.type === WALK ? 'seg walk' : 'seg');
    seg.style.flexGrow = String(Math.max(s.minutes || 1, 1));
    if (s.type !== WALK) {
      colored(seg, lineColor(s.type, s.lines[0]));
      if ((s.minutes || 0) >= 8) seg.append(el('span', 'seg-label', lineLabel(s))); // 칸이 좁으면 끝이 …로 줄어듦
    }
    bar.append(seg);
  }
  return bar;
}

// 탈 노선 목록: [7호선] › [종로11]
export function lineChips(route) {
  const chips = el('div', 'line-chips');
  route.segments.filter(s => s.type !== WALK).forEach((s, index) => {
    if (index) chips.append('›');
    chips.append(colored(el('span', 'line-chip', lineLabel(s)), lineColor(s.type, s.lines[0])));
  });
  return chips;
}

// 도착 정보 한 줄이 '곧 도착'인지: 2분 이내이거나 '전역·도착' 같은 문구일 때
export const isSoon = arrival => (arrival.seconds != null ? arrival.seconds <= 120 : /곧|도착|진입|전역/.test(arrival.message));
