import {ApiError} from '../../core/errors.mjs';
import {lunarText, toLunar, toSolar} from './lunar.mjs';
import {dateOfDay, dayOf, dayOfDate, isDate, kstDate, localText, weekdayOf} from './recur.mjs';
import {COLORS, COLOR_NAMES, ROLE_NAMES} from './service.mjs';

// 하루(AI 비서)가 쓰는 캘린더 도구. 도구 약속은 modules/transit/tools.mjs 머리말 참고.
// 일정 id는 '<일정 id>@<회차 시작 시각>' (반복 일정의 한 회차를 가리킴). 고치기·지우기에 그대로 씁니다.

const WEEKDAYS = '일월화수목금토';
const SCHEDULE_WORDS = /일정|스케줄|스케쥴|약속|캘린더|달력|계획|예약|뭐\s*(?:있|하|해)|바빠|바쁘|한가|비어\s*있|시간\s*(?:있|돼|되)/;
const RANGE_MAX = 62;

// 질문 글 → 볼 날짜 범위 {from, to} (한국 날짜). 여러 개면 글 앞쪽(이번 말)을 먼저. 날짜 말이 없으면 null
export function dateRange(text, now = Date.now()) {
  const today = dayOf(now);
  const week = today - ((weekdayOf(today) + 6) % 7); // 이번 주 월요일
  const ym = dateOfDay(today).split('-').map(Number);
  const monthEnd = (y, m) => dayOfDate(`${y}-${String(m).padStart(2, '0')}-01`) + new Date(Date.UTC(y, m, 0)).getUTCDate() - 1;
  const found = [];
  const add = (pattern, make) => {
    for (const match of text.matchAll(new RegExp(pattern.source, 'g'))) {
      const range = make(match);
      if (range) found.push({index: match.index, range});
    }
  };
  const one = d => [d, d];
  add(/오늘|금일/, () => one(today));
  add(/내일/, () => one(today + 1));
  add(/모레/, () => one(today + 2));
  add(/글피/, () => one(today + 3));
  add(/어제/, () => one(today - 1));
  add(/그저께|그제/, () => one(today - 2));
  add(/(이번|다음|다다음)\s*주\s*([월화수목금토일])요일/, m => one(week + {이번: 0, 다음: 7, 다다음: 14}[m[1]] + (('일월화수목금토'.indexOf(m[2]) + 6) % 7)));
  add(/(?<!(?:이번|다음)\s*주\s*)(?<![가-힣])([월화수목금토일])요일/, m => {
    const wd = '일월화수목금토'.indexOf(m[1]);
    return one(today + ((wd - weekdayOf(today) + 7) % 7));
  });
  add(/이번\s*주말|주말/, () => {
    const sat = week + 5;
    return [Math.max(today, sat), week + 6];
  });
  add(/다음\s*주말/, () => [week + 12, week + 13]);
  add(/이번\s*주(?!말)/, () => [today, week + 6]);
  add(/다음\s*주(?![말월화수목금토일\s]*요일)(?!말)/, () => [week + 7, week + 13]);
  add(/이번\s*달/, () => [today, monthEnd(ym[0], ym[1])]);
  add(/다음\s*달/, () => {
    const [y, m] = ym[1] === 12 ? [ym[0] + 1, 1] : [ym[0], ym[1] + 1];
    return [dayOfDate(`${y}-${String(m).padStart(2, '0')}-01`), monthEnd(y, m)];
  });
  add(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/, m => {
    let date = `${ym[0]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
    if (!isDate(date)) return null;
    if (dayOfDate(date) < today - 60) date = `${ym[0] + 1}${date.slice(4)}`; // 두 달 넘게 지난 날이면 내년
    return isDate(date) ? one(dayOfDate(date)) : null;
  });
  add(/(?<!월\s*)(?<!\d)(\d{1,2})\s*일(?!\s*(?:동안|간|정도|뒤|후|전))/, m => {
    const date = `${ym[0]}-${String(ym[1]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return isDate(date) ? one(dayOfDate(date)) : null;
  });
  if (!found.length) return null;
  found.sort((a, b) => a.index - b.index);
  const [from, to] = found[0].range;
  return {from: dateOfDay(from), to: dateOfDay(Math.max(from, to))};
}

// 미리 챙기기: 일정을 묻는 말이면 그 날짜(없으면 오늘부터 7일)의 일정
export function calendarPrefetch({text, now = Date.now()}) {
  if (!SCHEDULE_WORDS.test(text)) return null;
  const range = dateRange(text, now);
  if (range) return range;
  const today = dayOf(now);
  return {from: dateOfDay(today), to: dateOfDay(today + 6)};
}

// 하루가 읽기 좋게: 회차 하나 → 짧은 객체
function eventLine(event, calendarName) {
  const day = dayOf(event.start);
  const lastDay = event.allDay ? dayOf(event.end) - 1 : dayOf(event.end);
  const date = `${dateOfDay(day)}(${WEEKDAYS[weekdayOf(day)]})`;
  const time = event.allDay
    ? (lastDay > day ? `종일 ~${dateOfDay(lastDay).slice(5)}` : '종일')
    : `${localText(event.start).slice(11)}~${lastDay > day ? `${dateOfDay(lastDay).slice(5)} ` : ''}${localText(event.end).slice(11)}`;
  return {
    id: event.key, date, time, title: event.title, calendar: calendarName,
    ...(event.place ? {place: event.place} : {}),
    ...(event.memo ? {memo: event.memo.slice(0, 100)} : {}),
    ...(event.repeatText ? {repeat: event.repeatText} : {}),
    ...(event.by ? {by: event.by} : {}),
    ...(event.canEdit ? {} : {readOnly: true}),
  };
}

const splitId = id => {
  const match = /^([A-Za-z0-9_-]+)@(\d+)$/.exec(String(id || ''));
  if (!match) throw new ApiError(400, 'id는 calendar_events가 준 일정 id를 그대로 주세요.');
  return {id: match[1], occurrence: Number(match[2])};
};

const REPEATS = {none: null, daily: 'daily', weekly: 'weekly', monthly: 'monthly', yearly: 'yearly', lunar: 'lunar'};

export function calendarTools({service, now = () => Date.now()}) {
  function calendarsByName(account, name) {
    const list = service.overview(account).calendars;
    if (!name) return {list, picked: null};
    const wanted = String(name).replace(/\s*캘린더$/, '').trim();
    const picked = list.find(c => c.name === wanted) || list.find(c => c.name.includes(wanted) || wanted.includes(c.name));
    if (!picked) throw new ApiError(404, `"${name}" 캘린더가 없어요. 있는 캘린더: ${list.map(c => c.name).join(', ')}`);
    return {list, picked};
  }

  // 하루가 준 날짜·시각 → 저장 함수 입력 (lunar: date가 음력이면 올해 이후 처음 오는 양력 날짜로)
  function timeInput(args, {fallback} = {}) {
    let date = args.date ? String(args.date) : fallback?.date;
    if (args.lunar && date) {
      const [y, m, d] = date.split('-').map(Number);
      const thisYear = Number(kstDate(now()).slice(0, 4));
      const solar = [thisYear, thisYear + 1].map(year => toSolar(year, m, d, {clamp: true})).find(s => s && s >= kstDate(now()))
        || toSolar(y, m, d, {clamp: true});
      if (!solar) throw new ApiError(400, '음력 날짜를 양력으로 바꾸지 못했어요 (1990~2050년).');
      date = solar;
    }
    if (!isDate(date)) throw new ApiError(400, 'date는 YYYY-MM-DD로 주세요.');
    const allDay = args.allDay ?? (args.start ? false : fallback ? fallback.allDay : !args.start);
    if (allDay) return {allDay: true, start: date, end: args.endDate || (fallback?.allDay ? fallback.endDate : null) || date};
    const startClock = args.start || fallback?.start;
    if (!/^\d{2}:\d{2}$/.test(startClock || '')) throw new ApiError(400, 'start는 HH:MM(24시간)으로 주세요.');
    const endClock = args.end || (fallback && !args.start ? fallback.end : null);
    const endDate = args.endDate || date;
    let end = endClock ? `${endDate}T${endClock}` : null;
    if (!end) {
      const startMs = Date.parse(`${date}T${startClock}:00+09:00`);
      end = localText(startMs + (fallback?.length ?? 3600e3));
    }
    return {allDay: false, start: `${date}T${startClock}`, end};
  }

  return [
    {
      name: 'events',
      readOnly: true,
      prefetch: ({text}) => calendarPrefetch({text, now: now()}),
      warm: () => ({}), // 깨울 때 오늘 일정 + 올해 공휴일(천문연구원)을 받아 둠
      description: '사용자의 하루 캘린더 일정을 날짜 범위로 봅니다 (내 캘린더 + 공유 캘린더, 반복 일정은 회차별로). '
        + `from~to는 YYYY-MM-DD(포함, 최대 ${RANGE_MAX}일), 비우면 오늘 하루. 기본은 사용자가 달력에 켜 둔 캘린더만, calendar에 이름을 주면 그 캘린더만(숨긴 것도). `
        + 'query를 주면 제목·장소·메모에서 찾아 가까운 회차를 줍니다(날짜 무시). 공휴일(holidays)과 음력(lunar)도 같이 줍니다.',
      input: {
        type: 'object',
        properties: {
          from: {type: 'string', description: '시작 날짜 YYYY-MM-DD'},
          to: {type: 'string', description: '끝 날짜 YYYY-MM-DD (포함)'},
          calendar: {type: 'string', description: '캘린더 이름 (예: 가족). 비우면 켜 둔 캘린더 전부'},
          query: {type: 'string', description: '찾을 말 (예: 치과)'},
        },
        additionalProperties: false,
      },
      run: async ({args, account}) => {
        const {list, picked} = calendarsByName(account, args.calendar);
        const names = new Map(list.map(c => [c.id, c.name]));
        if (args.query) {
          const found = service.search(account, String(args.query)).events.filter(e => !picked || e.calendarId === picked.id);
          return {query: args.query, events: found.slice(0, 30).map(e => eventLine(e, names.get(e.calendarId)))};
        }
        const today = kstDate(now());
        const from = args.from ? String(args.from) : today;
        const to = args.to ? String(args.to) : from;
        if (!isDate(from) || !isDate(to)) throw new ApiError(400, '날짜는 YYYY-MM-DD로 주세요.');
        if (to < from) throw new ApiError(400, 'to가 from보다 앞이에요.');
        if (dayOfDate(to) - dayOfDate(from) >= RANGE_MAX) throw new ApiError(400, `한 번에 ${RANGE_MAX}일까지예요.`);
        const shown = picked ? [picked] : list.filter(c => !c.hidden);
        const result = await service.events(account, {from, to, calendarIds: shown.map(c => c.id)});
        const lunar = {};
        for (const [date, info] of Object.entries(result.days)) if (info.lunar) lunar[date] = info.lunar;
        const holidays = Object.fromEntries(Object.entries(result.days).filter(([, info]) => info.holiday).map(([date, info]) => [date, info.holiday]));
        const hidden = picked ? [] : list.filter(c => c.hidden).map(c => c.name);
        return {
          range: from === to ? from : `${from} ~ ${to}`, today,
          calendars: shown.map(c => c.name), ...(hidden.length ? {hiddenCalendars: hidden} : {}),
          events: result.events.slice(0, 80).map(e => eventLine(e, names.get(e.calendarId))),
          ...(Object.keys(holidays).length ? {holidays} : {}),
          lunar: from === to ? lunar[from] : `${lunar[from]} ~ ${lunar[to]} (음력)`,
        };
      },
    },
    {
      name: 'add',
      description: '하루 캘린더에 일정을 넣습니다. calendar를 비우면 사용자의 기본 캘린더. 종일이면 start를 비우세요. '
        + 'lunar: true면 date가 음력(YYYY-MM-DD의 월·일만 봄, 다가오는 날로). 음력 기념일은 repeat \'lunar\'(매년 음력). '
        + `reminders는 알림(사용자가 알림을 말할 때만, 비우면 알림 없음. 시작 몇 분 전, 종일 일정은 첫날 0시 기준: -540 = 당일 오전 9시, 900 = 하루 전 오전 9시). color: ${COLORS.map((c, i) => `${c}(${COLOR_NAMES[i]})`).join(', ')}.`,
      input: {
        type: 'object',
        properties: {
          title: {type: 'string'},
          date: {type: 'string', description: '날짜 YYYY-MM-DD'},
          start: {type: 'string', description: '시작 HH:MM (24시간). 비우면 종일'},
          end: {type: 'string', description: '끝 HH:MM. 비우면 1시간'},
          endDate: {type: 'string', description: '여러 날 일정의 끝 날짜 YYYY-MM-DD'},
          calendar: {type: 'string', description: '캘린더 이름'},
          place: {type: 'string'},
          memo: {type: 'string'},
          repeat: {type: 'string', enum: Object.keys(REPEATS)},
          repeatUntil: {type: 'string', description: '반복 끝 날짜 YYYY-MM-DD'},
          lunar: {type: 'boolean'},
          reminders: {type: 'array', items: {type: 'integer'}},
          color: {type: 'string', enum: COLORS},
        },
        required: ['title', 'date'],
        additionalProperties: false,
      },
      run: async ({args, account}) => {
        const {list, picked} = calendarsByName(account, args.calendar);
        const calendar = picked || list.find(c => c.isDefault) || list.find(c => c.role !== 'viewer');
        if (!calendar) throw new ApiError(400, '일정을 넣을 수 있는 캘린더가 없어요.');
        const time = timeInput(args);
        const freq = REPEATS[args.repeat || 'none'];
        const input = {
          ...time, calendarId: calendar.id, title: args.title, place: args.place, memo: args.memo, color: args.color,
          repeat: freq ? {freq, until: args.repeatUntil} : null,
          reminders: Array.isArray(args.reminders) ? args.reminders : [], // 말하지 않으면 알림 없음 (화면 기본값과 같음)
        };
        const {id} = service.saveEvent(account, input);
        const start = time.allDay ? Date.parse(`${time.start}T00:00:00+09:00`) : Date.parse(`${time.start}:00+09:00`);
        return {ok: true, id: `${id}@${start}`, calendar: calendar.name, date: time.start.slice(0, 10), time: time.allDay ? '종일' : time.start.slice(11),
          ...(freq === 'lunar' ? {lunar: lunarText(toLunar(time.start.slice(0, 10)))} : {})};
      },
    },
    {
      name: 'update',
      description: '하루 캘린더 일정을 고칩니다 (calendar_events의 id). 바꿀 것만 주세요. 반복 일정이면 scope: one(이 회차만) | after(이 회차부터) | all(전부, 기본).',
      input: {
        type: 'object',
        properties: {
          id: {type: 'string'},
          title: {type: 'string'},
          date: {type: 'string', description: '새 날짜 YYYY-MM-DD'},
          start: {type: 'string', description: '새 시작 HH:MM'},
          end: {type: 'string', description: '새 끝 HH:MM'},
          allDay: {type: 'boolean'},
          place: {type: 'string'},
          memo: {type: 'string'},
          calendar: {type: 'string', description: '옮길 캘린더 이름'},
          scope: {type: 'string', enum: ['one', 'after', 'all']},
        },
        required: ['id'],
        additionalProperties: false,
      },
      run: async ({args, account}) => {
        const {id, occurrence} = splitId(args.id);
        const found = (await service.events(account, {from: kstDate(occurrence), to: kstDate(occurrence)})).events.find(e => e.key === args.id);
        if (!found) throw new ApiError(404, '그 일정을 찾지 못했어요. calendar_events로 id를 다시 확인하세요.');
        const {picked} = args.calendar ? calendarsByName(account, args.calendar) : {picked: null};
        const fallback = {
          date: kstDate(found.start), allDay: found.allDay, endDate: kstDate(found.end - (found.allDay ? 1 : 0)),
          start: localText(found.start).slice(11), end: localText(found.end).slice(11), length: found.end - found.start,
        };
        const time = timeInput({...args, lunar: false}, {fallback});
        service.saveEvent(account, {
          id, occurrence, scope: args.scope || 'all', ...time, calendarId: picked?.id || found.calendarId,
          title: args.title ?? found.title, place: args.place ?? found.place, memo: args.memo ?? found.memo, color: found.color,
          repeat: found.repeat, reminders: found.reminders,
        });
        return {ok: true};
      },
    },
    {
      name: 'delete',
      description: '하루 캘린더 일정을 지웁니다 (calendar_events의 id). 반복 일정이면 scope: one(이 회차만) | after(이 회차부터) | all(전부). 지우기 전에 어떤 일정인지 사용자에게 확인하세요.',
      input: {
        type: 'object',
        properties: {id: {type: 'string'}, scope: {type: 'string', enum: ['one', 'after', 'all']}},
        required: ['id'],
        additionalProperties: false,
      },
      run: async ({args, account}) => {
        const {id, occurrence} = splitId(args.id);
        service.deleteEvent(account, {id, occurrence, scope: args.scope || 'one'});
        return {ok: true};
      },
    },
    {
      name: 'lunar',
      readOnly: true,
      description: '양력 ↔ 한국 음력 바꾸기 (한국천문연구원 자료, 1990~2050년). solar(YYYY-MM-DD)를 주면 음력, lunar(YYYY-MM-DD, 윤달이면 leap: true)를 주면 양력.',
      input: {
        type: 'object',
        properties: {solar: {type: 'string'}, lunar: {type: 'string'}, leap: {type: 'boolean'}},
        additionalProperties: false,
      },
      run: async ({args}) => {
        if (args.solar) {
          const lunar = isDate(args.solar) ? toLunar(args.solar) : null;
          if (!lunar) throw new ApiError(400, '1990~2050년 양력 날짜(YYYY-MM-DD)를 주세요.');
          return {solar: args.solar, lunar: `${lunar.year}-${String(lunar.month).padStart(2, '0')}-${String(lunar.day).padStart(2, '0')}${lunar.leap ? ' (윤달)' : ''}`};
        }
        const [y, m, d] = String(args.lunar || '').split('-').map(Number);
        const solar = toSolar(y, m, d, {leap: Boolean(args.leap)});
        if (!solar) throw new ApiError(400, '그런 음력 날짜가 없어요 (1990~2050년, 윤달이면 leap).');
        return {lunar: args.lunar, solar};
      },
    },
    {
      name: 'calendars',
      readOnly: true,
      description: '사용자의 하루 캘린더 목록 (이름, 기본 캘린더, 내 권한, 함께 보는 사람).',
      input: {type: 'object', properties: {}, additionalProperties: false},
      run: async ({account}) => ({
        calendars: service.overview(account).calendars.map(c => ({
          name: c.name, ...(c.isDefault ? {default: true} : {}), ...(c.hidden ? {hidden: true} : {}), role: ROLE_NAMES[c.role],
          ...(c.shared ? {members: c.members.filter(m => !m.me).map(m => `${m.name}(${m.status === 'invited' ? '초대 중' : ROLE_NAMES[m.role]})`)} : {}),
        })),
      }),
    },
  ];
}
