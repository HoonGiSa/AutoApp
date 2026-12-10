import {createAccountStore} from './account-store.mjs';
import {canUse} from './auth/access.mjs';
import {ApiError} from './errors.mjs';
import {addMonths, dateOfDay, dayDots, dayLabel, dayOf, dayOfDate, hhmm, monthGrid, spanDays, weekdayOf, ymOf} from '../public/calendar/dates.js';

// 휴대폰 홈 화면 위젯용 읽기 주소. 웹앱은 폰 위젯을 못 내서, 위젯을 그려 주는 앱(아이폰 Scriptable)이 이 주소를 읽어 그립니다.
//   GET  /api/widget/calendar[?month=YYYY-MM]   이번 달 달력(날마다 색깔 점)과 다가오는 일정. 그리기 좋게 다 계산해서 줌
//        인증: Authorization: Bearer haru_... (위젯 전용 토큰, scopes ['widget']). 쿠키 로그인은 받지 않음 — 위젯 앱은 구글 로그인을 못 함
//        읽기만 됨. 숨긴 캘린더는 뺌. 메모·장소·만든 사람은 안 보냄(홈 화면에 보일 것만)
//   GET  /api/widget/tokens          내 위젯 토큰 목록 (원문 없이)
//   POST /api/widget/token {name}    토큰 만들기 → {token} (원문은 이때 한 번만)
//   POST /api/widget/revoke {id}     토큰 끊기
// 시리 토큰(siri)·하루 MCP 토큰(hunbis)과 서로 못 씀.

export const WIDGET_SCOPE = 'widget';
const TOKENS_MAX = 5;
const UPCOMING_DAYS = 30;
const UPCOMING_MAX = 8;
const DAY_EVENTS_MAX = 4; // 달력 한 칸에 보내는 일정 제목 수 (넘는 수는 more)
const LANES_MAX = 4; // 달력 한 주에 놓는 일정 줄 수 (넘치는 일정은 날마다 hidden 수로)
const FEATURE = 'calendar';

// 한 주의 일정 줄 배치(하루 캘린더 화면과 같은 방식): 여러 날 일정은 한 줄로 이어서, 빈 줄을 위에서부터 채움
//   → {lanes: [[{from: 0~6, span, t, c, bar}]], hidden: [날마다 줄에 못 들어간 일정 수]}
export function weekLanes(events, weekStart, colorOf, max = LANES_MAX) {
  const segments = [];
  for (const event of events) {
    const [first, last] = spanDays(event);
    if (last < weekStart || first > weekStart + 6) continue;
    segments.push({event, from: Math.max(first, weekStart) - weekStart, to: Math.min(last, weekStart + 6) - weekStart, bar: event.allDay || last > first});
  }
  segments.sort((a, b) => a.from - b.from || Number(b.bar) - Number(a.bar) || (b.to - b.from) - (a.to - a.from) || a.event.start - b.event.start);
  const lanes = [];
  const hidden = new Array(7).fill(0);
  for (const segment of segments) {
    let lane = lanes.findIndex(row => row.every(other => other.from + other.span - 1 < segment.from || other.from > segment.to));
    if (lane === -1 && lanes.length < max) lane = lanes.push([]) - 1;
    if (lane === -1) {
      for (let d = segment.from; d <= segment.to; d++) hidden[d] += 1;
      continue;
    }
    lanes[lane].push({from: segment.from, span: segment.to - segment.from + 1, t: segment.event.title, c: colorOf(segment.event), bar: segment.bar});
  }
  for (const row of lanes) row.sort((a, b) => a.from - b.from);
  return {lanes, hidden};
}

// 캘린더 12색 [라이트, 다크] — public/style.css의 --cal-<색>과 같아야 함 (tests/widget.test.mjs가 검사)
export const WIDGET_COLORS = {
  red: ['#e5534b', '#ff8a80'], orange: ['#ee8a2f', '#ffb36b'], yellow: ['#d9a800', '#f5d25c'], lime: ['#86b83b', '#b9e27a'],
  green: ['#3a9f66', '#7fd6a3'], teal: ['#2a9d93', '#7fd9d0'], sky: ['#3d9be0', '#8cc8f5'], blue: ['#4a6fe3', '#9db2fb'],
  navy: ['#3b4a8f', '#a4b0ea'], purple: ['#8f5fd6', '#c9aef5'], pink: ['#df5f9b', '#f7a8cb'], gray: ['#8c8580', '#b8b0aa'],
};

// calendar: 캘린더 모듈 (service.overview·service.events). 없으면(DB 없는 실행) 경로를 만들지 않음
export function createWidgetRoutes({db, calendar, now = Date.now}) {
  if (!calendar?.service) return [];
  const accounts = createAccountStore(db);
  const {service} = calendar;
  const widgetTokens = userId => accounts.listDeviceTokens(userId).filter(t => t.scopes.includes(WIDGET_SCOPE));

  function who(req) {
    const header = String(req.headers.authorization || '');
    const found = header.startsWith('Bearer ') ? accounts.findDeviceToken(header.slice(7).trim()) : null;
    if (!found || !found.scopes.includes(WIDGET_SCOPE)) throw new ApiError(401, '위젯 토큰이 맞지 않아요. 하루 설정의 홈 화면 위젯에서 토큰을 다시 만들어 주세요.');
    if (!canUse(found.account, FEATURE)) throw new ApiError(403, '이 계정은 캘린더를 쓸 수 없어요.');
    return found.account;
  }

  async function calendarView({req, url}) {
    const account = who(req);
    const today = dayOf(now());
    const asked = /^\d{4}-(0[1-9]|1[0-2])$/.test(url.searchParams.get('month') || '') ? url.searchParams.get('month') : null;
    const month = asked ? {y: Number(asked.slice(0, 4)), m: Number(asked.slice(5))} : ymOf(today);
    const grid = monthGrid(month.y, month.m);
    const calendars = service.overview(account).calendars;
    const shown = new Map(calendars.filter(c => !c.hidden).map(c => [c.id, c]));
    const colorOf = event => event.color || shown.get(event.calendarId)?.color || 'gray';
    const only = data => data.events.filter(e => shown.has(e.calendarId));
    const isBar = event => { const [first, last] = spanDays(event); return event.allDay || last > first; };

    const monthData = await service.events(account, {from: dateOfDay(grid.start), to: dateOfDay(grid.end)});
    const monthEvents = only(monthData);
    const weeks = [];
    const bars = []; // 주마다 일정 줄 배치 (큰 위젯이 여러 날 일정을 이어서 그림)
    for (let weekStart = grid.start; weekStart <= grid.end; weekStart += 7) {
      bars.push(weekLanes(monthEvents, weekStart, colorOf));
      weeks.push(Array.from({length: 7}, (_, i) => {
        const day = weekStart + i;
        const info = monthData.days[dateOfDay(day)] || {};
        // 그날 걸친 일정 (종일·여러 날 먼저 — service.events 순서 그대로)
        const onDay = monthEvents.filter(event => { const [first, last] = spanDays(event); return first <= day && day <= last; })
          .sort((a, b) => Number(isBar(b)) - Number(isBar(a)));
        return {
          n: Number(dateOfDay(day).slice(8)),
          other: day < grid.first || day > grid.last,
          today: day === today,
          tone: i === 0 || info.holiday ? 'sun' : i === 6 ? 'sat' : '',
          dots: dayDots(monthEvents, day, colorOf),
          // 칸 안 제목(예전 방식, 받아 둔 옛 그리기 코드용 — 지금은 bars로 이어서 그림): t 제목, c 색, bar 종일·여러 날
          events: onDay.slice(0, DAY_EVENTS_MAX).map(event => ({t: event.title, c: colorOf(event), bar: isBar(event)})),
          more: Math.max(0, onDay.length - DAY_EVENTS_MAX),
        };
      }));
    }

    // 다가오는 일정: 오늘부터, 여러 날 일정은 시작한 날(지났으면 오늘)에 한 번
    const ahead = await service.events(account, {from: dateOfDay(today), to: dateOfDay(today + UPCOMING_DAYS)});
    const upcoming = [];
    for (const event of only(ahead)) {
      const [first, last] = spanDays(event);
      if (last < today) continue;
      // 오늘 일정 중 이미 끝난 것은 뺌
      if (!event.allDay && event.end <= now()) continue;
      upcoming.push({event, day: Math.max(first, today), first, last});
    }
    upcoming.sort((a, b) => a.day - b.day || Number(b.event.allDay) - Number(a.event.allDay) || a.event.start - b.event.start);
    const dayName = day => (day === today ? '오늘' : day === today + 1 ? '내일' : `${dateOfDay(day).slice(5).replace('-', '.').replace(/^0/, '')} ${'일월화수목금토'[weekdayOf(day)]}`);

    const todayInfo = monthData.days[dateOfDay(today)] || {};
    const next = addMonths(month, 1);
    const prev = addMonths(month, -1);
    return {
      title: `${month.m}월`,
      year: month.y,
      month: `${month.y}-${String(month.m).padStart(2, '0')}`,
      prevMonth: `${prev.y}-${String(prev.m).padStart(2, '0')}`,
      nextMonth: `${next.y}-${String(next.m).padStart(2, '0')}`,
      today: {date: dateOfDay(today), label: dayLabel(today), lunar: todayInfo.lunar || '', holiday: todayInfo.holiday || ''},
      weekdays: [...'일월화수목금토'],
      weeks,
      bars,
      upcoming: upcoming.slice(0, UPCOMING_MAX).map(({event, day, first, last}) => ({
        day: dayName(day),
        time: event.allDay ? (last > first ? `~${dateOfDay(last).slice(5).replace('-', '.')}` : '종일') : first < day ? '계속' : hhmm(event.start),
        title: event.title,
        color: colorOf(event),
        today: day === today,
      })),
      more: Math.max(0, upcoming.length - UPCOMING_MAX),
      colors: WIDGET_COLORS,
      page: '/calendar/',
    };
  }

  const routes = [
    {method: 'GET', path: '/api/widget/calendar', access: 'public', handle: calendarView},

    {method: 'GET', path: '/api/widget/tokens', access: 'user', handle: ({account}) => ({
      tokens: widgetTokens(account.id).map(({id, name, prefix, createdAt, lastUsedAt}) => ({id, name, prefix, createdAt, lastUsedAt})),
    })},

    {method: 'POST', path: '/api/widget/token', access: 'user', handle: ({account, body}) => {
      if (!canUse(account, FEATURE)) throw new ApiError(403, '이 계정은 캘린더를 쓸 수 없어요.');
      if (widgetTokens(account.id).length >= TOKENS_MAX) throw new ApiError(400, `위젯 토큰은 ${TOKENS_MAX}개까지예요. 안 쓰는 토큰을 먼저 끊어 주세요.`);
      const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 40) : '홈 화면 위젯';
      const {id, token} = accounts.createDeviceToken(account.id, {name, scopes: [WIDGET_SCOPE]}, now());
      accounts.audit({userId: account.id, action: 'widget.token.create', detail: {id}});
      return {id, name, token};
    }},

    {method: 'POST', path: '/api/widget/revoke', access: 'user', handle: ({account, body}) => {
      const mine = widgetTokens(account.id).some(t => t.id === body?.id);
      if (!mine || !accounts.revokeDeviceToken(account.id, body.id, now())) throw new ApiError(404, '토큰을 찾지 못했어요.');
      accounts.audit({userId: account.id, action: 'widget.token.revoke', detail: {id: body.id}});
      return {ok: true};
    }},
  ];

  return routes.map(route => ({...route, core: true}));
}
