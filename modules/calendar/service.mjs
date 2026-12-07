import {canUse} from '../../core/auth/access.mjs';
import {ApiError} from '../../core/errors.mjs';
import {lunarText, toLunar} from './lunar.mjs';
import {cleanRepeat, dateOfDay, DAY, dayOf, dayOfDate, isDate, kstDate, lastEndOf, localText, occurrences, parseLocal, repeatText, startOfDay, weekdayOf} from './recur.mjs';

// 캘린더 기능의 규칙: 누가 무엇을 할 수 있는지, 일정 저장·반복 나누기, 다른 사람에게 바뀐 일 알리기.
// 화면 API(index.mjs)와 하루 도구(tools.mjs)가 같이 씁니다. SQL은 store.mjs에만.
//
// 권한(캘린더마다, calendar_members.role): owner 관리자(이름·초대·권한·삭제) / editor 편집(일정 넣기·고치기·지우기) / viewer 보기만
// 사람마다 따로: 캘린더 색·숨김·변경 알림·기본 캘린더·일정 알림. 일정 색은 정하면 모두에게 같게.

export const FEATURE = 'calendar';
export const COLORS = ['red', 'orange', 'yellow', 'lime', 'green', 'teal', 'sky', 'blue', 'navy', 'purple', 'pink', 'gray'];
export const COLOR_NAMES = ['빨강', '주황', '노랑', '연두', '초록', '청록', '하늘', '파랑', '남색', '보라', '분홍', '회색'];
export const ROLES = ['owner', 'editor', 'viewer'];
export const ROLE_NAMES = {owner: '관리자', editor: '편집', viewer: '보기만'};
const NAME_MAX = 20;
const TITLE_MAX = 100;
const PLACE_MAX = 200;
const MEMO_MAX = 2000;
const REMINDERS_MAX = 5;
const CALENDARS_MAX = 30;
export const RANGE_MAX_DAYS = 400;

const text = (value, max) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const bad = message => new ApiError(400, message);
const WEEKDAYS = '일월화수목금토';

// '12월 9일(수) 오후 3:00' / 종일이면 날짜만
export function whenText(startAt, allDay) {
  const day = dayOf(startAt);
  const [, m, d] = dateOfDay(day).split('-').map(Number);
  const date = `${m}월 ${d}일(${WEEKDAYS[weekdayOf(day)]})`;
  return allDay ? date : `${date} ${clockText(startAt)}`;
}
export function clockText(ms) {
  const [h, min] = localText(ms).slice(11).split(':').map(Number);
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(min).padStart(2, '0')}`;
}

export function createCalendarService({store, accounts, notify = async () => 0, holidays = null, now = () => Date.now(), log = console}) {
  const nameOf = userId => accounts.get(userId)?.name || '(알 수 없음)';
  const need = account => {
    if (!account) throw new ApiError(503, '캘린더는 로그인이 켜져 있어야 써요.');
    return account;
  };

  // 이 사람이 그 캘린더에서 할 수 있는지 (보기·편집·관리자)
  function access(account, calendarId, level = 'view') {
    const member = calendarId ? store.member(String(calendarId), account.id) : null;
    if (!member || member.status !== 'active') throw new ApiError(404, '캘린더를 찾지 못했어요.');
    if (level === 'edit' && member.role === 'viewer') throw new ApiError(403, '이 캘린더는 보기만 할 수 있어요.');
    if (level === 'owner' && member.role !== 'owner') throw new ApiError(403, '캘린더 관리자만 할 수 있어요.');
    return member;
  }

  const active = account => store.calendarsOf(account.id).filter(({member}) => member.status === 'active');

  // 처음 쓰는 사람에게 '내 캘린더'를 만들어 주고, 기본 캘린더가 없으면 편집할 수 있는 첫 캘린더로
  function ensureDefault(account) {
    const mine = active(account);
    if (!mine.length) {
      store.createCalendar({name: '내 캘린더', userId: account.id, color: 'sky', isDefault: true, now: now()});
      return;
    }
    if (!mine.some(({member}) => member.isDefault && member.role !== 'viewer')) {
      const editable = mine.find(({member}) => member.role !== 'viewer');
      if (editable) store.setDefault(account.id, editable.calendar.id);
    }
  }

  function calendarView(account, {calendar, member}) {
    const members = store.membersOf(calendar.id);
    return {
      id: calendar.id,
      name: calendar.name,
      color: member.color,
      hidden: member.hidden,
      notify: member.notify,
      isDefault: member.isDefault,
      role: member.role,
      shared: members.length > 1,
      members: members.map(m => ({userId: m.userId, name: nameOf(m.userId), role: m.role, status: m.status, me: m.userId === account.id})),
    };
  }

  // 캘린더 목록 + 받은 초대
  function overview(account) {
    need(account);
    ensureDefault(account);
    const all = store.calendarsOf(account.id);
    return {
      calendars: all.filter(({member}) => member.status === 'active').map(entry => calendarView(account, entry)),
      invites: all.filter(({member}) => member.status === 'invited').map(({calendar, member}) => ({
        calendarId: calendar.id, name: calendar.name, role: member.role, from: member.invitedBy ? nameOf(member.invitedBy) : '',
        members: store.membersOf(calendar.id).filter(m => m.status === 'active').map(m => nameOf(m.userId)),
      })),
    };
  }

  // 초대할 수 있는 사람: 캘린더 기능을 쓰는 다른 하루 계정 (이름 + 가린 이메일)
  function people(account) {
    need(account);
    const hint = email => {
      const [id, domain] = String(email || '').split('@');
      return id && domain ? `${id.slice(0, 2)}${'*'.repeat(Math.max(1, Math.min(4, id.length - 2)))}@${domain}` : '';
    };
    return {people: accounts.list().filter(a => a.id !== account.id && canUse(a, FEATURE)).map(a => ({id: a.id, name: a.name, hint: hint(a.email)}))};
  }

  const cleanColor = (color, fallback = null) => {
    if (color === undefined || color === null || color === '') return fallback;
    if (!COLORS.includes(color)) throw bad('색이 올바르지 않아요.');
    return color;
  };
  const cleanName = name => {
    const clean = text(name, NAME_MAX + 1);
    if (!clean || clean.length > NAME_MAX) throw bad(`캘린더 이름은 1~${NAME_MAX}자로 적어 주세요.`);
    return clean;
  };

  function createCalendar(account, body) {
    need(account);
    if (store.calendarsOf(account.id).length >= CALENDARS_MAX) throw bad(`캘린더는 ${CALENDARS_MAX}개까지 만들 수 있어요.`);
    const used = new Set(active(account).map(({member}) => member.color));
    const color = cleanColor(body?.color, COLORS.find(c => !used.has(c)) || 'gray');
    const id = store.createCalendar({name: cleanName(body?.name), userId: account.id, color, now: now()});
    return {id};
  }

  // 이름(관리자만), 내 색·숨김·알림·기본 캘린더(사람마다)
  function updateCalendar(account, body) {
    need(account);
    const member = access(account, body?.id);
    if (body.name !== undefined) {
      if (member.role !== 'owner') throw new ApiError(403, '캘린더 이름은 관리자만 바꿀 수 있어요.');
      store.renameCalendar(member.calendarId, cleanName(body.name), now());
    }
    const changes = {};
    if (body.color !== undefined) changes.color = cleanColor(body.color, member.color);
    if (body.hidden !== undefined) changes.hidden = Boolean(body.hidden);
    if (body.notify !== undefined) changes.notify = Boolean(body.notify);
    store.updateMember(member.calendarId, account.id, changes);
    if (body.isDefault === true) {
      if (member.role === 'viewer') throw bad('보기만 하는 캘린더는 기본 캘린더로 정할 수 없어요.');
      store.setDefault(account.id, member.calendarId);
    }
    return {ok: true};
  }

  function deleteCalendar(account, body) {
    need(account);
    const member = access(account, body?.id, 'owner');
    if (active(account).length <= 1) throw bad('캘린더가 하나는 있어야 해요. 새 캘린더를 만든 뒤 지워 주세요.');
    store.deleteCalendar(member.calendarId);
    return {ok: true};
  }

  // 나가기: 내 화면에서만 사라지고 일정은 남음. 마지막 관리자가 나가면 다음 사람이 관리자, 아무도 없으면 캘린더 삭제
  function leaveCalendar(account, body) {
    need(account);
    const member = access(account, body?.id);
    if (active(account).length <= 1) throw bad('캘린더가 하나는 있어야 해요.');
    store.transaction(() => {
      store.removeMember(member.calendarId, account.id);
      store.settleCalendar(member.calendarId);
    });
    ensureDefault(account);
    return {ok: true};
  }

  function invite(account, body) {
    need(account);
    const member = access(account, body?.id, 'owner');
    const role = body?.role || 'editor';
    if (!['editor', 'viewer'].includes(role)) throw bad('권한이 올바르지 않아요.');
    const target = accounts.get(String(body?.userId || ''));
    if (!target || target.id === account.id || !canUse(target, FEATURE)) throw bad('초대할 수 없는 계정이에요.');
    if (store.member(member.calendarId, target.id)) throw bad('이미 이 캘린더에 있거나 초대한 사람이에요.');
    store.addMember({calendarId: member.calendarId, userId: target.id, role, status: 'invited', color: member.color, invitedBy: account.id, now: now()});
    const calendar = store.getCalendar(member.calendarId);
    send(target.id, {title: '하루 캘린더 초대', body: `${account.name}님이 '${calendar.name}' 캘린더에 초대했어요.`, url: '/calendar/?invites', tag: `cal-invite-${calendar.id}`});
    return {ok: true};
  }

  // 관리자가 멤버 권한 바꾸기·내보내기 (자기 자신은 '나가기')
  function setMember(account, body) {
    need(account);
    const member = access(account, body?.id, 'owner');
    const target = store.member(member.calendarId, String(body?.userId || ''));
    if (!target || target.userId === account.id) throw bad('바꿀 수 없는 사람이에요.');
    if (body.remove) {
      store.transaction(() => {
        store.removeMember(member.calendarId, target.userId);
        store.settleCalendar(member.calendarId);
      });
      return {ok: true};
    }
    if (!ROLES.includes(body.role)) throw bad('권한이 올바르지 않아요.');
    store.updateMember(member.calendarId, target.userId, {role: body.role});
    return {ok: true};
  }

  function answerInvite(account, body) {
    need(account);
    const member = store.member(String(body?.id || ''), account.id);
    if (!member || member.status !== 'invited') throw new ApiError(404, '초대를 찾지 못했어요.');
    if (body.accept) {
      const used = new Set(active(account).map(({member: m}) => m.color));
      store.updateMember(member.calendarId, account.id, {status: 'active', joinedAt: now(), color: used.has(member.color) ? (COLORS.find(c => !used.has(c)) || member.color) : member.color});
      const calendar = store.getCalendar(member.calendarId);
      if (member.invitedBy) send(member.invitedBy, {title: `하루 캘린더 · ${calendar.name}`, body: `${account.name}님이 초대를 수락했어요.`, url: '/calendar/', tag: `cal-invite-${calendar.id}`});
    } else {
      store.removeMember(member.calendarId, account.id);
    }
    return {ok: true};
  }

  // ── 일정 ──
  function send(userId, message) {
    Promise.resolve(notify(userId, message)).catch(error => log.error?.(`캘린더 알림 실패: ${error.message}`));
  }

  // 공유 캘린더에서 다른 사람이 일정을 넣거나 바꾸거나 지우면 (알림을 켠 사람에게)
  function notifyChange(account, calendarId, verb, event) {
    const calendar = store.getCalendar(calendarId);
    if (!calendar) return;
    for (const m of store.membersOf(calendarId)) {
      if (m.status !== 'active' || !m.notify || m.userId === account.id) continue;
      send(m.userId, {
        title: `하루 캘린더 · ${calendar.name}`,
        body: `${account.name}님이 '${event.title}' 일정을 ${verb} (${whenText(event.startAt, event.allDay)})`,
        url: `/calendar/?d=${kstDate(event.startAt)}`,
        tag: `cal-change-${calendarId}`,
      });
    }
  }

  // 화면·하루가 보낸 일정 → 저장할 값 (틀리면 ApiError 400)
  // 종일: start·end = 'YYYY-MM-DD'(끝날 포함), 시간: 'YYYY-MM-DDTHH:MM'(한국 시각)
  function cleanEvent(input) {
    const title = text(input?.title, TITLE_MAX + 1);
    if (!title || title.length > TITLE_MAX) throw bad(`제목을 1~${TITLE_MAX}자로 적어 주세요.`);
    const allDay = Boolean(input.allDay);
    let startAt;
    let endAt;
    if (allDay) {
      const endDate = input.end || input.start;
      if (!isDate(input.start) || !isDate(endDate)) throw bad('날짜가 올바르지 않아요.');
      startAt = startOfDay(dayOfDate(input.start));
      endAt = startOfDay(dayOfDate(endDate) + 1);
    } else {
      startAt = parseLocal(input.start);
      endAt = input.end ? parseLocal(input.end) : startAt + 3600e3;
      if (!Number.isFinite(startAt) || !Number.isFinite(endAt)) throw bad('시작·끝 시각이 올바르지 않아요.');
    }
    if (endAt < startAt || (allDay && endAt === startAt)) throw bad('끝이 시작보다 앞이에요.');
    if (endAt - startAt > 366 * DAY) throw bad('일정은 1년까지 길게 잡을 수 있어요.');
    let repeat;
    try {
      repeat = cleanRepeat(input.repeat, dayOf(startAt));
    } catch (error) {
      throw bad(error.message);
    }
    const reminders = [...new Set((Array.isArray(input.reminders) ? input.reminders : []).map(Number))].sort((a, b) => a - b);
    if (reminders.length > REMINDERS_MAX || !reminders.every(m => Number.isInteger(m) && m >= -1440 && m <= 60 * 24 * 30)) throw bad('알림 설정이 올바르지 않아요.');
    return {
      calendarId: String(input.calendarId || ''), title, allDay, startAt, endAt, repeat,
      color: cleanColor(input.color), place: text(input.place, PLACE_MAX), memo: typeof input.memo === 'string' ? input.memo.trim().slice(0, MEMO_MAX) : '', reminders,
    };
  }

  const row = event => ({...event, lastEndAt: lastEndOf(event)});
  const isOccurrence = (event, at) => occurrences(event, at, at + 1).includes(at);

  function saveEvent(account, input) {
    need(account);
    const data = cleanEvent(input);
    access(account, data.calendarId, 'edit');
    const by = {userId: account.id, now: now()};
    if (!input.id) {
      const id = store.transaction(() => {
        const newId = store.insertEvent(row({...data, exdates: []}), by);
        store.setReminders(newId, account.id, data.reminders);
        return newId;
      });
      notifyChange(account, data.calendarId, '넣었어요', data);
      return {id};
    }
    const old = store.getEvent(String(input.id));
    if (!old) throw new ApiError(404, '일정을 찾지 못했어요.');
    access(account, old.calendarId, 'edit');
    const occurrence = old.repeat ? Number(input.occurrence ?? old.startAt) : old.startAt;
    if (old.repeat && !isOccurrence(old, occurrence)) throw bad('고칠 회차를 찾지 못했어요.');
    let scope = old.repeat ? (input.scope || 'all') : 'all';
    if (scope === 'after' && occurrence === old.startAt) scope = 'all';
    if (!['all', 'one', 'after'].includes(scope)) throw bad('어느 일정을 고칠지 골라 주세요.');
    let id = old.id;
    store.transaction(() => {
      if (scope === 'all') {
        // 반복 일정의 한 회차에서 '모든 일정'을 고치면 원래 시작도 같은 만큼 옮김
        const shift = old.repeat ? data.startAt - occurrence : 0;
        const startAt = old.repeat ? old.startAt + shift : data.startAt;
        let repeat = data.repeat;
        if (repeat) repeat = cleanRepeat(input.repeat, dayOf(startAt));
        store.updateEvent(old.id, row({...data, repeat, startAt, endAt: startAt + (data.endAt - data.startAt), exdates: old.exdates.map(x => x + shift)}), by);
      } else {
        // 이 일정만: 원래 반복에서 그 회차를 빼고 새 일정 / 이후 일정: 원래 반복을 전날까지로 줄이고 새 반복
        const rest = scope === 'one'
          ? {...old, exdates: [...old.exdates, occurrence]}
          : {...old, repeat: {...old.repeat, until: dateOfDay(dayOf(occurrence) - 1)}};
        store.updateEvent(old.id, row(rest), {userId: old.updatedBy, now: old.updatedAt});
        id = store.insertEvent(row({...data, repeat: scope === 'one' ? null : data.repeat, exdates: []}), by);
        store.copyReminders(old.id, id);
      }
      store.setReminders(id, account.id, data.reminders);
    });
    notifyChange(account, data.calendarId, '바꿨어요', data);
    return {id};
  }

  function deleteEvent(account, input) {
    need(account);
    const old = store.getEvent(String(input?.id || ''));
    if (!old) throw new ApiError(404, '일정을 찾지 못했어요.');
    access(account, old.calendarId, 'edit');
    const occurrence = old.repeat ? Number(input.occurrence ?? old.startAt) : old.startAt;
    if (old.repeat && !isOccurrence(old, occurrence)) throw bad('지울 회차를 찾지 못했어요.');
    let scope = old.repeat ? (input.scope || 'all') : 'all';
    if (scope === 'after' && occurrence === old.startAt) scope = 'all';
    if (scope === 'all') store.deleteEvent(old.id);
    else if (scope === 'one') store.updateEvent(old.id, row({...old, exdates: [...old.exdates, occurrence]}), {userId: account.id, now: now()});
    else if (scope === 'after') store.updateEvent(old.id, row({...old, repeat: {...old.repeat, until: dateOfDay(dayOf(occurrence) - 1)}}), {userId: account.id, now: now()});
    else throw bad('어느 일정을 지울지 골라 주세요.');
    notifyChange(account, old.calendarId, '지웠어요', {...old, startAt: occurrence});
    return {ok: true};
  }

  // 날짜 범위(포함)의 일정 회차 + 날마다 음력·공휴일
  // calendarIds: 볼 캘린더 (없으면 내가 보는 캘린더 전부 — 숨긴 것도, 화면이 체크로 거름)
  async function events(account, {from, to, calendarIds = null}) {
    need(account);
    if (!isDate(from) || !isDate(to) || to < from) throw bad('날짜 범위가 올바르지 않아요.');
    if (dayOfDate(to) - dayOfDate(from) >= RANGE_MAX_DAYS) throw bad(`한 번에 ${RANGE_MAX_DAYS}일까지 볼 수 있어요.`);
    const mine = active(account);
    const roles = new Map(mine.map(({member}) => [member.calendarId, member.role]));
    const ids = calendarIds ? calendarIds.filter(id => roles.has(id)) : [...roles.keys()];
    const start = startOfDay(dayOfDate(from));
    const end = startOfDay(dayOfDate(to) + 1);
    const found = store.eventsIn(ids, start, end);
    const reminders = store.remindersOf(found.map(e => e.id), account.id);
    const list = [];
    for (const event of found) {
      for (const at of occurrences(event, start, end)) {
        list.push({
          key: `${event.id}@${at}`, id: event.id, at, calendarId: event.calendarId, title: event.title, allDay: event.allDay,
          start: at, end: at + (event.endAt - event.startAt), color: event.color, place: event.place, memo: event.memo,
          repeat: event.repeat, repeatText: repeatText(event.repeat, event.startAt), reminders: reminders.get(event.id) || [],
          by: event.createdBy && event.createdBy !== account.id ? nameOf(event.createdBy) : '',
          canEdit: roles.get(event.calendarId) !== 'viewer',
        });
      }
    }
    // 종일 먼저, 그다음 시작 시각 순
    list.sort((a, b) => dayOf(a.start) - dayOf(b.start) || Number(b.allDay) - Number(a.allDay) || a.start - b.start || a.title.localeCompare(b.title));
    const days = {};
    const holidayMap = holidays ? await holidays.between(from, to).catch(() => ({})) : {};
    for (let d = dayOfDate(from); d <= dayOfDate(to); d++) {
      const date = dateOfDay(d);
      const info = {lunar: lunarText(toLunar(date))};
      if (holidayMap[date]) info.holiday = holidayMap[date];
      days[date] = info;
    }
    return {events: list, days};
  }

  // 제목·장소·메모에서 찾기 → 일정마다 가까운 회차 하나 (다가오는 것 먼저, 그다음 지난 것)
  function search(account, query) {
    need(account);
    const q = text(query, 50);
    if (!q) return {events: []};
    const mine = active(account);
    const roles = new Map(mine.map(({member}) => [member.calendarId, member.role]));
    const t = now();
    const results = store.searchEvents([...roles.keys()], q).map(event => {
      const length = event.endAt - event.startAt;
      const next = occurrences(event, t, t + 3 * 366 * DAY, {limit: 1})[0];
      const past = next === undefined ? occurrences(event, event.startAt, t).at(-1) : undefined;
      const at = next ?? past ?? event.startAt;
      return {
        key: `${event.id}@${at}`, id: event.id, at, calendarId: event.calendarId, title: event.title, allDay: event.allDay,
        start: at, end: at + length, color: event.color, place: event.place, memo: event.memo, repeat: event.repeat,
        repeatText: repeatText(event.repeat, event.startAt), canEdit: roles.get(event.calendarId) !== 'viewer', upcoming: next !== undefined,
      };
    });
    results.sort((a, b) => (a.upcoming === b.upcoming ? (a.upcoming ? a.start - b.start : b.start - a.start) : a.upcoming ? -1 : 1));
    return {events: results.slice(0, 50)};
  }

  return {access, overview, people, createCalendar, updateCalendar, deleteCalendar, leaveCalendar, invite, setMember, answerInvite,
    cleanEvent, saveEvent, deleteEvent, events, search, active, ensureDefault, nameOf};
}
