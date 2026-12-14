import {canUse} from '../../core/auth/access.mjs';
import {ApiError} from '../../core/errors.mjs';
import {dateOfDay, dayOf, dayOfDate, isDate, startOfDay, weekdayOf} from '../calendar/recur.mjs';

// 예약(때 맞춰 알림)의 규칙: 만들기·목록·켜고 끄기·지우기와, 때가 된 예약 보내기(tick).
// 여기는 '알림'(저장한 글을 그대로 휴대폰 알림으로, AI를 거치지 않음)입니다. 브리핑(하루에게 물어 답을 알림)은 briefing-service.mjs가 따로 맡고, 때 계산(plan·nextTime)만 같이 씁니다.
// 시각은 한국 시간 고정(캘린더와 같음). 반복 규칙: {freq: daily | weekly | monthly, clock: 0시부터 분, days?: [요일 0=일], day?: 날짜}

export const FEATURE = 'schedule';
export const LIMIT = 30; // 계정마다 걸어 둘 수 있는 예약 수
export const TEXT_MAX = 200;
export const CHECK_MS = 20 * 1000; // '20분 뒤'가 1분씩 늦지 않게 20초마다 확인 (DB 한 번 읽기)
export const MINUTE = 60e3;
export const CATCH_UP_MS = 10 * MINUTE; // 서버가 꺼져 있던 동안 지난 것은 10분 안의 것만 늦게라도 보냄
const DONE_KEEP_MS = 24 * 60 * MINUTE; // 끝난 한 번짜리를 목록에 남겨 두는 시간
const MAX_AHEAD_DAYS = 366;
const WEEKDAYS = '일월화수목금토';

const clockOf = text => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
  return match && +match[1] < 24 && +match[2] < 60 ? +match[1] * 60 + +match[2] : null;
};
const clockText = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const matches = (repeat, day) => (repeat.freq === 'daily' ? true
  : repeat.freq === 'weekly' ? repeat.days.includes(weekdayOf(day))
    : Number(dateOfDay(day).slice(8)) === repeat.day);

// 반복 예약이 after보다 뒤에 처음 울릴 시각 (31일처럼 없는 날은 그 달을 건너뜀)
export function nextTime(repeat, after) {
  const first = dayOf(after);
  for (let day = first; day <= first + 400; day += 1) {
    const at = startOfDay(day) + repeat.clock * MINUTE;
    if (at > after && matches(repeat, day)) return at;
  }
  return null;
}

// '매일 07:00', '평일 07:00', '매주 월·수 08:00', '매월 15일 09:00'
export function repeatText(repeat) {
  if (!repeat) return '';
  const days = repeat.freq === 'weekly' ? [...repeat.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)) : [];
  const what = repeat.freq === 'daily' ? '매일'
    : repeat.freq === 'monthly' ? `매월 ${repeat.day}일`
      : days.join() === '1,2,3,4,5' ? '평일' : days.join() === '6,0' ? '주말' : `매주 ${days.map(d => WEEKDAYS[d]).join('·')}`;
  return `${what} ${clockText(repeat.clock)}`;
}

// '오늘 18:30', '내일 07:00', '12/15(화) 09:00'
export function whenText(at, now) {
  const day = dayOf(at);
  const gap = day - dayOf(now);
  const date = gap === 0 ? '오늘' : gap === 1 ? '내일' : gap === 2 ? '모레' : `${dateOfDay(day).slice(5).replace('-', '/')}(${WEEKDAYS[weekdayOf(day)]})`;
  return `${date} ${clockText(Math.floor((at - startOfDay(day)) / MINUTE))}`;
}

// 반복 말 → 규칙. days: ['월', '수'] 또는 [1, 3]
function repeatRule(kind, {clock, days, date, now}) {
  if (!kind || kind === 'none') return null;
  const base = date ? dayOfDate(date) : dayOf(now);
  if (kind === 'daily') return {freq: 'daily', clock};
  if (kind === 'weekdays') return {freq: 'weekly', clock, days: [1, 2, 3, 4, 5]};
  if (kind === 'weekly') {
    const list = [...new Set((Array.isArray(days) ? days : []).map(d => (typeof d === 'number' ? d : WEEKDAYS.indexOf(String(d).trim()[0]))))];
    if (list.some(d => !Number.isInteger(d) || d < 0 || d > 6)) throw new ApiError(400, 'days는 요일(월·화·수·목·금·토·일)로 주세요.');
    return {freq: 'weekly', clock, days: list.length ? list : [weekdayOf(base)]};
  }
  if (kind === 'monthly') return {freq: 'monthly', clock, day: Number(dateOfDay(base).slice(8))};
  throw new ApiError(400, 'repeat는 none·daily·weekdays·weekly·monthly 중 하나예요.');
}

const cleanText = value => {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) throw new ApiError(400, '무엇을 알려 드릴지 text에 적어 주세요.');
  if (text.length > TEXT_MAX) throw new ApiError(400, `알림 글은 ${TEXT_MAX}자까지예요.`);
  return text;
};

// 입력 → 처음 울릴 시각과 반복 규칙 {nextAt, repeat}
export function plan(input, t) {
  const repeatKind = input.repeat && input.repeat !== 'none' ? String(input.repeat) : null;
  if (input.inMinutes !== undefined && input.inMinutes !== null) {
    const minutes = Number(input.inMinutes);
    if (repeatKind) throw new ApiError(400, '반복 예약은 inMinutes 대신 time(HH:MM)으로 주세요.');
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_AHEAD_DAYS * 1440) throw new ApiError(400, 'inMinutes는 1분 이상, 1년 안으로 주세요.');
    return {nextAt: t + minutes * MINUTE, repeat: null};
  }
  const clock = clockOf(input.time);
  if (clock === null) throw new ApiError(400, '언제 알릴지 inMinutes(몇 분 뒤)나 time(HH:MM, 24시간)을 주세요.');
  if (input.date && !isDate(input.date)) throw new ApiError(400, 'date는 YYYY-MM-DD로 주세요.');
  let nextAt;
  let repeat = null;
  if (repeatKind) {
    repeat = repeatRule(repeatKind, {clock, days: input.days, date: input.date, now: t});
    // 날짜를 줬으면 그날부터, 아니면 지금 다음에 오는 때부터
    nextAt = nextTime(repeat, input.date ? Math.max(t, startOfDay(dayOfDate(input.date)) - 1) : t);
  } else if (input.date) {
    nextAt = startOfDay(dayOfDate(input.date)) + clock * MINUTE;
    if (nextAt <= t) throw new ApiError(400, '이미 지난 시각이에요. 날짜와 시각을 다시 확인해 주세요.');
  } else {
    // 날짜가 없으면 오늘 그 시각, 이미 지났으면 내일
    nextAt = startOfDay(dayOf(t)) + clock * MINUTE;
    if (nextAt <= t) nextAt += 1440 * MINUTE;
  }
  if (nextAt === null || nextAt - t > MAX_AHEAD_DAYS * 1440 * MINUTE) throw new ApiError(400, '예약은 1년 안의 시각까지 걸 수 있어요.');
  return {nextAt, repeat};
}

// paused(userId): 그 계정이 예약을 전부 멈춰 두었는지 (pause.mjs)
export function createScheduleService({store, accounts, notify, now = () => Date.now(), log = console, paused = () => false}) {
  const view = (item, t) => ({
    id: item.id, text: item.text, at: item.nextAt, enabled: item.enabled, done: item.nextAt === null,
    when: item.nextAt === null ? '끝남' : whenText(item.nextAt, t),
    ...(item.repeat ? {repeat: repeatText(item.repeat), rule: item.repeat} : {}),
  });

  function own(account, id) {
    const item = store.get(String(id || ''), account.id);
    if (!item) throw new ApiError(404, '그 예약을 찾지 못했어요.');
    return item;
  }

  return {
    list(account) {
      const t = now();
      return {items: store.listOf(account.id).map(item => view(item, t)), limit: LIMIT, ...(paused(account.id) ? {paused: true} : {})};
    },

    // {text, inMinutes?} 또는 {text, time: 'HH:MM', date?: 'YYYY-MM-DD', repeat?, days?}
    create(account, input = {}) {
      const t = now();
      if (store.countOpen(account.id) >= LIMIT) throw new ApiError(400, `예약은 ${LIMIT}개까지 걸어 둘 수 있어요. 안 쓰는 예약을 지워 주세요.`);
      const id = store.create({userId: account.id, kind: 'notice', text: cleanText(input.text), ...plan(input, t), now: t});
      return view(store.get(id, account.id), t);
    },

    // 고치기: 준 것만 바꿈. 때(inMinutes·time·date·repeat·days)를 하나라도 주면 때를 통째로 다시 정함(만들 때와 같은 규칙). 고치면 켜짐
    update(account, input = {}) {
      const item = own(account, input.id);
      if (item.nextAt === null) throw new ApiError(400, '이미 끝난 예약이에요. 새로 만들어 주세요.');
      const t = now();
      const text = input.text === undefined ? item.text : cleanText(input.text);
      const timed = ['inMinutes', 'time', 'date', 'repeat', 'days'].some(key => input[key] !== undefined && input[key] !== null);
      let {nextAt, repeat} = item;
      if (timed) ({nextAt, repeat} = plan(input, t));
      else if (nextAt <= t) nextAt = repeat ? nextTime(repeat, t) : nextAt;
      if (nextAt <= t) throw new ApiError(400, '이미 지난 예약이에요. 언제 알릴지도 같이 정해 주세요.');
      store.update(item.id, account.id, {text, nextAt, repeat});
      return view(store.get(item.id, account.id), t);
    },

    // 켜고 끄기. 다시 켜는 반복 예약은 지금 다음 때부터
    setEnabled(account, {id, enabled} = {}) {
      const item = own(account, id);
      if (item.nextAt === null) throw new ApiError(400, '이미 끝난 예약이에요.');
      const t = now();
      let nextAt = item.nextAt;
      if (enabled && nextAt <= t) {
        if (!item.repeat) throw new ApiError(400, '이미 지난 예약이에요. 지우고 새로 만들어 주세요.');
        nextAt = nextTime(item.repeat, t);
      }
      store.setEnabled(item.id, account.id, Boolean(enabled), nextAt);
      return view(store.get(item.id, account.id), t);
    },

    remove(account, {id} = {}) {
      const item = own(account, id);
      store.remove(item.id, account.id);
      return {ok: true, text: item.text};
    },

    // 때가 된 예약을 보내고 다음 때로 넘김. 보낸 수를 돌려줌
    async tick() {
      const t = now();
      let sent = 0;
      for (const item of store.due(t)) {
        const late = t - item.nextAt > CATCH_UP_MS;
        const allowed = canUse(accounts.get(item.userId), FEATURE);
        const send = !late && allowed && !paused(item.userId); // 전부 멈춤이면 울리지 않고 다음 때로
        // 먼저 넘겨 두어, 알림이 실패해도 같은 예약이 되풀이해 울리지 않게
        store.advance(item.id, {nextAt: item.repeat ? nextTime(item.repeat, t) : null, sentAt: send ? t : null});
        if (!send) continue;
        sent += 1;
        Promise.resolve(notify(item.userId, {
          title: item.text.length > 60 ? `${item.text.slice(0, 59)}…` : item.text,
          body: item.repeat ? `예약 알림 · ${repeatText(item.repeat)}` : `예약 알림 · ${whenText(item.nextAt, t)}`,
          url: '/schedule/',
          tag: `schedule-${item.id}-${item.nextAt}`, // 울릴 때마다 다른 꼬리표(지난 알림을 소리 없이 덮지 않게)
        })).catch(error => log.error?.(`예약 알림 실패: ${error.message}`));
      }
      store.purgeDone(t - DONE_KEEP_MS);
      return sent;
    },
  };
}
