// 대중교통 모듈이 홈 화면에 올리는 위젯들.
// 위젯 약속(모든 모듈 공통, AGENTS.md 참고):
//   options()  : 추가할 때 고를 설정 목록 {choices: [{label, detail, settings}], empty}. 없으면 생략.
//   render(frame, settings) : frame.body에 내용을 그리고, 멈출 때 부를 정리 함수를 돌려줍니다.
//     frame = {body, setTitle(text), setLink(href), onRefresh(fn)}
import {createTripRepository, tripPath} from '/transit/storage.js';
import {syncedStorage} from '/sync.js';
import {arrivalMessage} from '/transit/arrival-display.js';
import {searchRoutes} from '/transit/route-search.js';
import {orderRoutes, pinsOf} from '/transit/route-pins.js';
import {shortLine} from '/transit/line-colors.js';
import {el, clock, durationLine, metaLine, segmentBar, lineChips, isSoon} from '/transit/route-view.js';
import {hueAt, loadStyle} from '/shell.js';

// 홈 화면에서도 대중교통 위젯 모양이 나오도록 이 기능의 CSS를 불러옵니다.
loadStyle('/transit/transit.css');

const API = '/api/transit';
const LIVE_REFRESH_MS = 30000;

const trips = () => createTripRepository(syncedStorage);

async function get(path) {
  const response = await fetch(path);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const tripLink = trip => '/transit/?trip=' + encodeURIComponent(trip.id);

// ── 경로 위젯: 저장한 길 하나의 최적 경로 + 첫 승차 지점 실시간 도착정보 ──

const commute = {
  async options() {
    const items = await trips().list();
    return {
      choices: items.map(trip => ({
        label: trip.name,
        detail: tripPath(trip),
        settings: {tripId: trip.id},
      })),
      empty: '대중교통 기능에서 자주 가는 길을 먼저 저장해 주세요.',
    };
  },

  render(frame, settings) {
    let timer = null;
    let stopped = false;
    let route = null;

    async function arrivals(live) {
      clearTimeout(timer);
      if (stopped || !route || document.hidden) return;
      try {
        const data = await get(`${API}/arrivals?` + new URLSearchParams({route: route.arrivalToken}));
        if (stopped) return;
        // 처음 타는 구간(번호가 가장 작은 그룹)의 도착정보만 보여줍니다.
        const first = [...data.groups].sort((a, b) => a.index - b.index)[0];
        const lines = [];
        for (const item of first?.items || []) {
          if (item.status !== 'ok') {
            lines.push(el('div', 'arrival-line muted', `${shortLine(item.label)} · ${item.message}`));
            continue;
          }
          for (const arrival of item.arrivals.slice(0, 2)) {
            const line = el('div', 'arrival-line');
            line.append(el('b', '', shortLine(item.label)), el('span', isSoon(arrival) ? 'soon' : '', arrivalMessage(arrival)));
            lines.push(line);
          }
        }
        live.replaceChildren(
          el('div', 'widget-sub', `${first?.start || '승차 지점'} 승차 · ${clock(new Date(data.checkedAt))} 실시간`),
          ...(lines.length ? lines : [el('div', 'arrival-line muted', '실시간 정보가 없는 노선이에요.')]),
        );
        const auto = data.groups.some(g => g.items.some(i => !['needs_setup', 'unsupported'].includes(i.status)));
        if (auto) timer = setTimeout(() => arrivals(live), LIVE_REFRESH_MS);
      } catch (error) {
        if (!stopped) live.replaceChildren(el('div', 'arrival-line muted', error.message || '도착정보를 확인하지 못했어요.'));
      }
    }

    // 경로는 서버가 저장한 것(12시간)을 씀 — 위젯 새로고침은 실시간을 다시 보려고 누르는 일이 많아 ODsay(하루 30회)를 쓰지 않음
    async function load() {
      clearTimeout(timer);
      const trip = await trips().get(settings.tripId).catch(() => null);
      if (stopped) return;
      if (!trip) {
        frame.setTitle('저장경로');
        frame.body.replaceChildren(el('p', 'widget-empty', '저장한 길이 삭제됐어요. 편집에서 이 위젯을 지워 주세요.'));
        return;
      }
      frame.setTitle(trip.name);
      frame.setLink(tripLink(trip));
      frame.body.replaceChildren(el('p', 'widget-empty', '경로를 확인하고 있어요…'));
      try {
        const data = await searchRoutes({sx: trip.origin.x, sy: trip.origin.y, ex: trip.destination.x, ey: trip.destination.y, ...(trip.via ? {vx: trip.via.x, vy: trip.via.y} : {})});
        if (stopped) return;
        route = orderRoutes(data.routes, pinsOf(trip))[0]; // 즐겨찾기한 경로가 있으면 그 경로
        if (!route) {
          frame.body.replaceChildren(el('p', 'widget-empty', '조회 가능한 경로가 없어요.'));
          return;
        }
        const live = el('div', 'arrivals');
        frame.body.replaceChildren(
          durationLine(route, new Date(data.fetchedAt)),
          metaLine(route),
          segmentBar(route),
          lineChips(route),
          live,
        );
        arrivals(live);
      } catch (error) {
        if (!stopped) frame.body.replaceChildren(el('p', 'widget-empty', error.message));
      }
    }

    // 화면을 다시 볼 때 실시간 정보를 이어서 갱신합니다.
    const onVisible = () => {
      const live = frame.body.querySelector('.arrivals');
      if (!document.hidden && live) arrivals(live);
    };
    document.addEventListener('visibilitychange', onVisible);
    frame.onRefresh(load);
    load();

    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  },
};

// ── 자주 가는 길 위젯: 저장한 길 바로가기 ──

const shortcuts = {
  render(frame) {
    frame.setTitle('자주 가는 길');
    frame.setLink('/transit/');
    trips().list().then(items => {
      if (!items.length) {
        frame.body.replaceChildren(el('p', 'widget-empty', '대중교통 기능에서 길을 저장하면 여기에 나타나요.'));
        return;
      }
      const list = el('div', 'favorites');
      list.append(...items.map((trip, index) => {
        const link = el('a', 'favorite ' + hueAt(index));
        link.href = tripLink(trip);
        link.append(el('strong', '', trip.name), el('span', '', tripPath(trip)));
        return link;
      }));
      frame.body.replaceChildren(list);
    }).catch(error => frame.body.replaceChildren(el('p', 'widget-empty', error.message)));
  },
};

export const widgets = {commute, shortcuts};
