// 캘린더 모듈이 홈 화면에 올리는 위젯. 위젯 약속은 AGENTS.md "홈 위젯 규칙" 참고.
import {getJson} from '/api.js';
import {loadStyle} from '/shell.js';
import {dateOfDay, dayLabel, hhmm, spanDays, todayNum} from '/calendar/dates.js';

loadStyle('/calendar/calendar.css');

const DAYS = 7; // 오늘부터 7일
const SHOW = 6; // 보여줄 일정 수
const REFRESH_MS = 10 * 60 * 1000; // DB만 읽어서 가볍지만 자주 바뀌지 않음

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const upcoming = {
  render(frame) {
    let stopped = false;
    let timer = null;
    frame.setLink('/calendar/');

    async function load() {
      clearTimeout(timer);
      try {
        const today = todayNum();
        const [{calendars}, data] = await Promise.all([
          getJson('/api/calendar/calendars'),
          getJson(`/api/calendar/events?from=${dateOfDay(today)}&to=${dateOfDay(today + DAYS - 1)}`),
        ]);
        if (stopped) return;
        const colors = new Map(calendars.map(c => [c.id, c.color]));
        const shown = new Set(calendars.filter(c => !c.hidden).map(c => c.id));
        // 날마다 묶기 (여러 날 일정은 시작한 날, 지났으면 오늘에)
        const byDay = new Map();
        let count = 0;
        for (const event of data.events.filter(e => shown.has(e.calendarId))) {
          const [first, last] = spanDays(event);
          if (last < today || count >= SHOW) continue;
          // 시간 일정은 이미 끝났으면 빼기
          if (!event.allDay && event.end <= Date.now()) continue;
          const day = Math.max(first, today);
          if (!byDay.has(day)) byDay.set(day, []);
          byDay.get(day).push(event);
          count += 1;
        }
        const box = el('div', 'cal-widget');
        for (const day of [...byDay.keys()].sort((a, b) => a - b)) {
          const head = el('div', 'cal-widget-day', day === today ? '오늘' : day === today + 1 ? '내일' : dayLabel(day, {short: true}));
          const holiday = data.days[dateOfDay(day)]?.holiday;
          if (holiday) head.append(el('span', 'hol', holiday));
          box.append(head);
          for (const event of byDay.get(day)) {
            const row = el('div', 'cal-widget-row');
            row.style.setProperty('--c', `var(--cal-${event.color || colors.get(event.calendarId) || 'gray'})`);
            row.append(el('i'), el('time', '', event.allDay || spanDays(event)[0] < day ? '종일' : hhmm(event.start)), el('span', '', event.title));
            box.append(row);
          }
        }
        if (!byDay.size) box.append(el('p', 'widget-empty', `앞으로 ${DAYS}일 동안 일정이 없어요.`));
        frame.body.replaceChildren(box);
      } catch (error) {
        if (!stopped) frame.body.replaceChildren(el('p', 'widget-empty', error.message));
      }
      if (!stopped) timer = setTimeout(load, REFRESH_MS);
    }

    frame.onRefresh(load);
    frame.body.replaceChildren(el('p', 'widget-empty', '일정을 불러오는 중…'));
    load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  },
};

export const widgets = {upcoming};
