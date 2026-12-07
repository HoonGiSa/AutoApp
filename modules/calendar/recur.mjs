import {toLunar, toSolar} from './lunar.mjs';

// 날짜 계산과 반복 일정 펼치기. 한국 시간(UTC+9, 서머타임 없음)으로 계산합니다.
// '날 번호'는 1970-01-01(한국 날짜)부터 센 날 수, 시각은 UTC 밀리초.

export const DAY = 86400e3;
const KST = 9 * 3600e3;
export const dayOf = ms => Math.floor((ms + KST) / DAY); // 그 시각의 한국 날짜 번호
export const startOfDay = day => day * DAY - KST; // 한국 날짜 0시의 시각
export const dateOfDay = day => new Date(day * DAY).toISOString().slice(0, 10);
export const dayOfDate = date => Date.parse(`${date}T00:00:00Z`) / DAY;
export const kstDate = ms => dateOfDay(dayOf(ms));
export const weekdayOf = day => (((day + 4) % 7) + 7) % 7; // 0 = 일요일
export const isDate = text => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && dateOfDay(dayOfDate(text)) === text;
// 'YYYY-MM-DDTHH:MM' (한국 시각) → 시각
export function parseLocal(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) || !isDate(text.slice(0, 10))) return NaN;
  const [h, m] = text.slice(11).split(':').map(Number);
  return h < 24 && m < 60 ? startOfDay(dayOfDate(text.slice(0, 10))) + (h * 60 + m) * 60e3 : NaN;
}
export const localText = ms => new Date(ms + KST).toISOString().slice(0, 16); // 시각 → 'YYYY-MM-DDTHH:MM'

const ymd = day => {
  const d = new Date(day * DAY);
  return {y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate()};
};
// 없는 날(2월 30일 등)이면 null
const dayOfYmd = (y, m, d) => {
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? t / DAY : null;
};

export const FREQS = ['daily', 'weekly', 'monthly', 'yearly', 'lunar'];
export const REPEAT_NAMES = {daily: '매일', weekly: '매주', monthly: '매월', yearly: '매년', lunar: '매년 (음력)'};

// 반복 규칙 정리 → {freq, interval, days?, until?} 또는 null(반복 안 함). 틀리면 Error
export function cleanRepeat(repeat, startDay) {
  if (!repeat || repeat.freq === 'none') return null;
  if (!FREQS.includes(repeat.freq)) throw new Error('반복 방법이 올바르지 않아요.');
  const interval = repeat.interval === undefined ? 1 : Number(repeat.interval);
  if (!Number.isInteger(interval) || interval < 1 || interval > 99) throw new Error('반복 간격이 올바르지 않아요.');
  const clean = {freq: repeat.freq, interval};
  if (repeat.freq === 'weekly') {
    const days = [...new Set((Array.isArray(repeat.days) && repeat.days.length ? repeat.days : [weekdayOf(startDay)]).map(Number))].sort();
    if (!days.every(d => Number.isInteger(d) && d >= 0 && d <= 6)) throw new Error('반복 요일이 올바르지 않아요.');
    clean.days = days;
  }
  if (repeat.freq === 'lunar' && !toLunar(dateOfDay(startDay))) throw new Error('음력 반복은 1990 ~ 2050년 날짜만 돼요.');
  if (repeat.until) {
    if (!isDate(repeat.until)) throw new Error('반복 끝 날짜가 올바르지 않아요.');
    if (dayOfDate(repeat.until) < startDay) throw new Error('반복 끝 날짜가 시작보다 앞이에요.');
    clean.until = repeat.until;
  }
  return clean;
}

// 반복 일정의 회차 시작 날 번호를 차례로 (startDay부터, 앞쪽 fromDay 이전은 되도록 건너뜀)
function* candidateDays(repeat, startDay, fromDay) {
  const k = repeat.interval || 1;
  const ahead = Math.max(0, fromDay - startDay);
  if (repeat.freq === 'daily') {
    for (let d = startDay + Math.floor(ahead / k) * k; ; d += k) yield d;
  }
  if (repeat.freq === 'weekly') {
    const week0 = startDay - weekdayOf(startDay);
    for (let w = Math.floor(ahead / (7 * k)); ; w++) {
      for (const wd of repeat.days) {
        const d = week0 + w * 7 * k + wd;
        if (d >= startDay) yield d;
      }
    }
  }
  const s = ymd(startDay);
  if (repeat.freq === 'monthly') {
    const skip = Math.max(0, Math.floor((ahead / 31) / k) - 1);
    for (let n = skip; n < 12 * 200; n++) {
      const total = s.m - 1 + n * k;
      const d = dayOfYmd(s.y + Math.floor(total / 12), (total % 12) + 1, s.d);
      if (d !== null) yield d;
    }
  }
  if (repeat.freq === 'yearly') {
    const skip = Math.max(0, Math.floor((ahead / 366) / k) - 1);
    for (let n = skip; n < 200; n++) {
      const d = dayOfYmd(s.y + n * k, s.m, s.d);
      if (d !== null) yield d;
    }
  }
  if (repeat.freq === 'lunar') {
    const lunar = toLunar(dateOfDay(startDay));
    if (!lunar) return;
    const skip = Math.max(0, Math.floor((ahead / 385) / k) - 1);
    for (let n = skip; ; n++) {
      const year = lunar.year + n * k;
      if (year > 2050) return;
      // 윤달 기념일은 평달로, 그 해에 30일이 없으면 29일로
      const date = toSolar(year, lunar.month, lunar.day, {clamp: true});
      if (date) yield dayOfDate(date);
    }
  }
}

// 일정의 회차 중 [from, to) 시각과 겹치는 것들의 시작 시각 (오름차순)
// event: {startAt, endAt, repeat, exdates}
export function occurrences(event, from, to, {limit = 2000} = {}) {
  const length = Math.max(event.endAt - event.startAt, 0);
  const overlaps = start => start < to && start + Math.max(length, 1) > from;
  if (!event.repeat) return overlaps(event.startAt) ? [event.startAt] : [];
  const startDay = dayOf(event.startAt);
  const timeOfDay = event.startAt - startOfDay(startDay);
  const lastDay = event.repeat.until ? dayOfDate(event.repeat.until) : Infinity;
  const skip = new Set(event.exdates || []);
  const found = [];
  for (const day of candidateDays(event.repeat, startDay, dayOf(from - length))) {
    if (day > lastDay) break;
    const start = startOfDay(day) + timeOfDay;
    if (start >= to) break;
    if (overlaps(start) && !skip.has(start)) found.push(start);
    if (found.length >= limit) break;
  }
  return found;
}

// 반복이 끝나는 시각 (DB의 last_end_at): 반복 없으면 끝 시각, 끝없이 반복하면 null
export function lastEndOf({startAt, endAt, repeat}) {
  if (!repeat) return endAt;
  if (!repeat.until) return null;
  const last = occurrences({startAt, endAt, repeat}, startAt, startOfDay(dayOfDate(repeat.until) + 1));
  return last.length ? last.at(-1) + (endAt - startAt) : endAt;
}

// 반복을 사람 말로: '매주 월·수', '2주마다 화', '매년 (음력 3.5)'
export function repeatText(repeat, startAt) {
  if (!repeat) return '';
  const every = repeat.interval > 1
    ? `${repeat.interval}${{daily: '일', weekly: '주', monthly: '개월', yearly: '년', lunar: '년'}[repeat.freq]}마다`
    : REPEAT_NAMES[repeat.freq];
  const lunar = repeat.freq === 'lunar' ? toLunar(kstDate(startAt)) : null;
  const detail = repeat.freq === 'weekly' ? ` ${repeat.days.map(d => '일월화수목금토'[d]).join('·')}`
    : lunar ? ` (음력 ${lunar.month}.${lunar.day})` : '';
  const until = repeat.until ? `, ${repeat.until}까지` : '';
  return `${every.replace(' (음력)', '')}${detail}${until}`;
}
