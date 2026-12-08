import test from 'node:test';
import assert from 'node:assert/strict';
import {dayDots, dayOfDate, startOfDay} from '../public/calendar/dates.js';

// 줄인 달력의 색깔 점
const HOUR = 3_600_000;
const at = (date, hour) => startOfDay(dayOfDate(date)) + hour * HOUR;
const event = (color, from, to, allDay = false) => ({color, start: from, end: to, allDay});

test('a compact day shows one dot per colour, in order, at most three', () => {
  const day = dayOfDate('2026-12-08');
  const events = [
    event('orange', at('2026-12-08', 12), at('2026-12-08', 13)),
    event('orange', at('2026-12-08', 15), at('2026-12-08', 16)),
    event('blue', at('2026-12-07', 21), at('2026-12-10', 21)), // 여러 날 일정은 걸친 날마다
    event('green', at('2026-12-09', 9), at('2026-12-09', 10)),
    event('red', at('2026-12-08', 0), at('2026-12-09', 0), true),
    event('pink', at('2026-12-08', 20), at('2026-12-08', 21)),
  ];
  const colorOf = e => e.color;
  assert.deepEqual(dayDots(events, day, colorOf), ['orange', 'blue', 'red']);
  assert.deepEqual(dayDots(events, day + 1, colorOf), ['blue', 'green'], '종일 일정은 끝나는 날 0시의 다음 날에 안 걸림');
  assert.deepEqual(dayDots(events, day + 5, colorOf), []);
});
