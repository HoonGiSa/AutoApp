// 캘린더 화면의 날짜 계산 (서버 modules/calendar/recur.mjs와 같은 방식: 한국 시간 UTC+9 고정).
// '날 번호' = 1970-01-01(한국 날짜)부터 센 날 수, 시각 = UTC 밀리초.

const DAY = 86400e3;
const KST = 9 * 3600e3;
export const WEEKDAYS = '일월화수목금토';
export const dayOf = ms => Math.floor((ms + KST) / DAY);
export const startOfDay = day => day * DAY - KST;
export const dateOfDay = day => new Date(day * DAY).toISOString().slice(0, 10);
export const dayOfDate = date => Date.parse(`${date}T00:00:00Z`) / DAY;
export const weekdayOf = day => (((day + 4) % 7) + 7) % 7; // 0 = 일요일
export const todayNum = () => dayOf(Date.now());
export const localText = ms => new Date(ms + KST).toISOString().slice(0, 16); // 'YYYY-MM-DDTHH:MM'
export const pad = n => String(n).padStart(2, '0');
export const ymOf = day => {
  const [y, m] = dateOfDay(day).split('-').map(Number);
  return {y, m};
};
export const firstOfMonth = (y, m) => dayOfDate(`${y}-${pad(m)}-01`);
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const addMonths = ({y, m}, n) => {
  const total = y * 12 + (m - 1) + n;
  return {y: Math.floor(total / 12), m: (total % 12) + 1};
};

// 달력 칸: 그 달 1일이 있는 주 일요일 ~ 말일이 있는 주 토요일
export function monthGrid(y, m) {
  const first = firstOfMonth(y, m);
  const last = first + daysInMonth(y, m) - 1;
  return {first, last, start: first - weekdayOf(first), end: last + (6 - weekdayOf(last))};
}

// '오후 3:00'
export function clockText(ms) {
  const [h, min] = localText(ms).slice(11).split(':').map(Number);
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${pad(min)}`;
}
export const hhmm = ms => localText(ms).slice(11);

// '12월 9일 수요일', short면 '12월 9일 (수)'
export function dayLabel(day, {short = false, year = false} = {}) {
  const [y, m, d] = dateOfDay(day).split('-').map(Number);
  const head = `${year && y !== ymOf(todayNum()).y ? `${y}년 ` : ''}${m}월 ${d}일`;
  return short ? `${head} (${WEEKDAYS[weekdayOf(day)]})` : `${head} ${WEEKDAYS[weekdayOf(day)]}요일`;
}

// 회차가 걸친 날 [첫날, 끝날] (종일은 끝 시각 전날까지, 자정에 끝나는 시간 일정도 전날까지)
export function spanDays(event) {
  const first = dayOf(event.start);
  const last = event.allDay ? dayOf(event.end) - 1 : dayOf(Math.max(event.start, event.end - 1));
  return [first, Math.max(first, last)];
}

// 하루 목록에 쓰는 시각 두 줄: ['종일', ''] / ['15:00', '16:00'] / 여러 날이면 그날 기준
// 줄인 달력의 색깔 점: 그날 걸친 일정의 색을 겹치지 않게 순서대로, max개까지
export function dayDots(events, day, colorOf, max = 3) {
  const colors = [];
  for (const event of events) {
    const [first, last] = spanDays(event);
    if (day < first || day > last) continue;
    const color = colorOf(event);
    if (!colors.includes(color)) colors.push(color);
    if (colors.length === max) break;
  }
  return colors;
}

export function timeLines(event, day) {
  const [first, last] = spanDays(event);
  if (event.allDay) return ['종일', ''];
  if (first === last) return [hhmm(event.start), hhmm(event.end)];
  if (day === first) return [hhmm(event.start), '~'];
  if (day === last) return ['~', hhmm(event.end)];
  return ['종일', ''];
}

// 알림 고르기: 시간 일정은 시작 몇 분 전, 종일 일정은 첫날 0시 기준 (-540 = 당일 오전 9시)
export const TIMED_REMINDERS = [[0, '정시'], [5, '5분 전'], [10, '10분 전'], [15, '15분 전'], [30, '30분 전'], [60, '1시간 전'], [120, '2시간 전'], [1440, '하루 전'], [2880, '이틀 전'], [10080, '일주일 전']];
export const ALLDAY_REMINDERS = [[-540, '당일 오전 9시'], [900, '하루 전 오전 9시'], [2340, '이틀 전 오전 9시'], [9540, '일주일 전 오전 9시']];
export function reminderText(minutes, allDay) {
  const preset = (allDay ? ALLDAY_REMINDERS : TIMED_REMINDERS).find(([m]) => m === minutes);
  if (preset) return preset[1];
  if (minutes < 0) return `${Math.round(-minutes / 60)}시간 뒤`;
  return minutes % 1440 === 0 ? `${minutes / 1440}일 전` : minutes % 60 === 0 ? `${minutes / 60}시간 전` : `${minutes}분 전`;
}
