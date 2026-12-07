import {LUNAR_YEARS} from './lunar-data.mjs';

// 한국 음력 ↔ 양력 바꾸기 (음력표: lunar-data.mjs, 한국천문연구원 자료 1990 ~ 2050년 음력 11월).
// 날짜는 'YYYY-MM-DD' 글자, 음력은 {year, month, day, leap}. 표 밖이면 null.

const DAY = 86400e3;
const dayNum = date => Date.parse(`${date}T00:00:00Z`) / DAY;
const dateOf = n => new Date(n * DAY).toISOString().slice(0, 10);

// 음력 달을 순서대로 펼침: {year, month, leap, start(양력 날 번호), days}
const MONTHS = [];
for (const [year, start, days, leap] of LUNAR_YEARS) {
  let first = dayNum(start);
  for (let i = 0; i < days.length; i++) {
    const length = days[i] === '1' ? 30 : 29;
    MONTHS.push({year, month: leap && i >= leap ? i : i + 1, leap: Boolean(leap) && i === leap, start: first, days: length});
    first += length;
  }
}
export const LUNAR_RANGE = {from: dateOf(MONTHS[0].start), to: dateOf(MONTHS.at(-1).start + MONTHS.at(-1).days - 1)};

// 양력 → 음력
export function toLunar(date) {
  const n = dayNum(date);
  if (!Number.isFinite(n)) return null;
  let lo = 0;
  let hi = MONTHS.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const m = MONTHS[mid];
    if (n < m.start) hi = mid - 1;
    else if (n >= m.start + m.days) lo = mid + 1;
    else return {year: m.year, month: m.month, day: n - m.start + 1, leap: m.leap};
  }
  return null;
}

const monthOf = (year, month, leap) => MONTHS.find(m => m.year === year && m.month === month && m.leap === leap) || null;

// 음력 → 양력. clamp: 그 달에 30일이 없으면 29일로 (매년 음력 30일 기념일)
export function toSolar(year, month, day, {leap = false, clamp = false} = {}) {
  const m = monthOf(year, month, leap);
  if (!m || day < 1 || day > 30) return null;
  if (day > m.days) {
    if (!clamp) return null;
    day = m.days;
  }
  return dateOf(m.start + day - 1);
}

// 달력에 쓰는 짧은 글: '11.1', '윤3.15'
export const lunarText = lunar => (lunar ? `${lunar.leap ? '윤' : ''}${lunar.month}.${lunar.day}` : '');
