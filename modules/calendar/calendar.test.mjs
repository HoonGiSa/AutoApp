import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountStore} from '../../core/account-store.mjs';
import {openDb} from '../../core/db.mjs';
import {parseHolidays} from './holidays.mjs';
import {createCalendarModule} from './index.mjs';
import {LUNAR_YEARS} from './lunar-data.mjs';
import {toLunar, toSolar} from './lunar.mjs';
import {reminderBody} from './reminders.mjs';
import {cleanRepeat, dayOfDate, kstDate, occurrences, parseLocal, repeatText} from './recur.mjs';
import {calendarPrefetch, dateRange} from './tools.mjs';

// 캘린더 모듈: 음력, 반복, 권한·공유, 일정 나누기, 알림, 하루 도구

const at = text => parseLocal(text); // 'YYYY-MM-DDTHH:MM' 한국 시각
const quiet = {log() {}, error() {}};

function setup({now = at('2026-12-07T09:00')} = {}) {
  const db = openDb(':memory:');
  const accountStore = createAccountStore(db);
  const make = (name, features = ['calendar']) => accountStore.createAccount({email: `${name}@test.kr`, name, role: 'member', features, provider: 'google', subject: name});
  const people = {mom: make('엄마'), me: make('나'), dad: make('아빠'), guest: make('손님', ['weather'])};
  const sent = [];
  let clock = now;
  const module = createCalendarModule({
    env: {}, db, fetchJson: async () => { throw new Error('no network'); },
    accounts: {get: id => accountStore.getAccount(id), list: () => accountStore.listAccounts()},
    notify: async (userId, message) => { sent.push({userId, ...message}); return 1; },
    now: () => clock, holidaysFile: null, log: quiet,
  });
  const call = (method, path, account, input) => {
    const route = module.routes.find(r => r.method === method && r.path === path);
    if (method === 'GET') return route.handle({url: new URL(`http://haru/?${new URLSearchParams(input || {})}`), account});
    return route.handle({body: input, account});
  };
  return {db, module, people, sent, call, service: module.service, setNow: t => { clock = t; }, accountStore};
}

test('lunar table is continuous and matches KASI dates', () => {
  for (let i = 1; i < LUNAR_YEARS.length; i++) {
    const [, start, days] = LUNAR_YEARS[i - 1];
    const length = [...days].reduce((sum, d) => sum + (d === '1' ? 30 : 29), 0);
    assert.equal(kstDate(Date.parse(`${start}T00:00:00+09:00`) + length * 86400e3), LUNAR_YEARS[i][1], `${LUNAR_YEARS[i][0]}`);
  }
  assert.deepEqual(toLunar('2026-12-09'), {year: 2026, month: 11, day: 1, leap: false});
  assert.equal(toSolar(2027, 1, 1), '2027-02-07');
  assert.equal(toSolar(2017, 5, 1, {leap: true}), '2017-06-24'); // 윤5월
  assert.equal(toSolar(2026, 2, 30), null); // 2026년 음력 2월은 29일까지
  assert.equal(toSolar(2026, 2, 30, {clamp: true}), toSolar(2026, 2, 29));
  assert.equal(toLunar('1980-01-01'), null);
});

test('repeating events expand by day, week, month, year and lunar year', () => {
  const event = (start, end, repeat, exdates = []) => ({startAt: at(start), endAt: at(end), repeat: cleanRepeat(repeat, Math.floor((at(start) + 9 * 3600e3) / 86400e3)), exdates});
  const dates = list => list.map(t => kstDate(t));
  const from = at('2026-12-01T00:00');
  const to = at('2027-01-01T00:00');

  const weekly = event('2026-12-07T10:00', '2026-12-07T11:00', {freq: 'weekly', days: [1, 3]});
  assert.deepEqual(dates(occurrences(weekly, from, to)), ['2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16', '2026-12-21', '2026-12-23', '2026-12-28', '2026-12-30']);
  assert.equal(repeatText(weekly.repeat, weekly.startAt), '매주 월·수');

  const biweekly = event('2026-12-07T10:00', '2026-12-07T11:00', {freq: 'weekly', interval: 2, until: '2026-12-21'}, [at('2026-12-21T10:00')]);
  assert.deepEqual(dates(occurrences(biweekly, from, to)), ['2026-12-07']); // 21일은 빠진 회차

  const monthly = event('2026-01-31T09:00', '2026-01-31T10:00', {freq: 'monthly'});
  assert.deepEqual(dates(occurrences(monthly, at('2026-01-01T00:00'), at('2026-06-01T00:00'))), ['2026-01-31', '2026-03-31', '2026-05-31']);

  const leapDay = event('2024-02-29T00:00', '2024-03-01T00:00', {freq: 'yearly'});
  assert.deepEqual(dates(occurrences(leapDay, at('2024-01-01T00:00'), at('2029-01-01T00:00'))), ['2024-02-29', '2028-02-29']);

  // 음력 3월 5일 생일 → 해마다 양력 날짜가 바뀜
  const birthday = event(`${toSolar(2026, 3, 5)}T00:00`, `${toSolar(2026, 3, 6)}T00:00`, {freq: 'lunar'});
  assert.deepEqual(dates(occurrences(birthday, at('2026-01-01T00:00'), at('2029-01-01T00:00'))), [toSolar(2026, 3, 5), toSolar(2027, 3, 5), toSolar(2028, 3, 5)]);
  assert.match(repeatText(birthday.repeat, birthday.startAt), /매년 \(음력 3\.5\)/);

  // 여러 날 일정은 앞에서 시작해 범위 안까지 이어지면 보임
  const trip = event('2026-11-30T00:00', '2026-12-03T00:00', null);
  assert.deepEqual(dates(occurrences(trip, from, to)), ['2026-11-30']);
});

test('first visit makes a default calendar; sharing works between 하루 accounts', async () => {
  const {call, people: {mom, me, dad, guest}, sent} = setup();
  const first = await call('GET', 'calendars', mom);
  assert.equal(first.calendars.length, 1);
  assert.equal(first.calendars[0].name, '내 캘린더');
  assert.equal(first.calendars[0].isDefault, true);

  const {id: family} = await call('POST', 'calendars/create', mom, {name: '가족', color: 'yellow'});
  const candidates = (await call('GET', 'people', mom)).people.map(p => p.name);
  assert.deepEqual(candidates.sort(), ['나', '아빠']); // 캘린더 기능이 없는 손님은 빠짐
  assert.ok((await call('GET', 'people', mom)).people[0].hint.includes('*@test.kr'));
  assert.throws(() => call('POST', 'calendars/invite', mom, {id: family, userId: guest.id}), /초대할 수 없는/);

  await call('POST', 'calendars/invite', mom, {id: family, userId: me.id, role: 'editor'});
  await call('POST', 'calendars/invite', mom, {id: family, userId: dad.id, role: 'viewer'});
  assert.match(sent.at(-1).body, /엄마님이 '가족' 캘린더에 초대했어요/);
  const myView = await call('GET', 'calendars', me);
  assert.equal(myView.invites[0].name, '가족');
  assert.equal(myView.invites[0].from, '엄마');
  assert.throws(() => call('POST', 'calendars/invite', me, {id: family, userId: dad.id}), /캘린더를 찾지 못했어요/); // 수락 전

  await call('POST', 'invites/answer', me, {id: family, accept: true});
  await call('POST', 'invites/answer', dad, {id: family, accept: true});
  // 캘린더 색은 사람마다 (나는 하늘로 바꿔도 엄마는 노랑)
  await call('POST', 'calendars/update', me, {id: family, color: 'sky'});
  const mine = (await call('GET', 'calendars', me)).calendars.find(c => c.id === family);
  const moms = (await call('GET', 'calendars', mom)).calendars.find(c => c.id === family);
  assert.equal(mine.color, 'sky');
  assert.equal(moms.color, 'yellow');
  assert.equal(mine.shared, true);
  const roles = moms.members.map(m => `${m.name}:${m.role}:${m.status}`);
  assert.equal(roles[0], '엄마:owner:active'); // 관리자 먼저
  assert.deepEqual(roles.slice(1).sort(), ['나:editor:active', '아빠:viewer:active']);
  assert.throws(() => call('POST', 'calendars/update', me, {id: family, name: '우리집'}), /관리자만/);

  // 일정 색은 모두에게 같게, 보기만은 못 넣음
  sent.length = 0;
  const {id: dinner} = await call('POST', 'events/save', me, {calendarId: family, title: '엄마 생신 저녁', start: '2026-12-14T19:00', end: '2026-12-14T21:00', color: 'pink', place: '집'});
  assert.throws(() => call('POST', 'events/save', dad, {calendarId: family, title: '몰래', start: '2026-12-15T10:00'}), /보기만/);
  for (const who of [mom, dad]) {
    const {events, days} = await call('GET', 'events', who, {from: '2026-12-14', to: '2026-12-14'});
    assert.equal(events[0].color, 'pink');
    assert.equal(events[0].by, '나');
    assert.equal(events[0].canEdit, who === mom);
    assert.equal(days['2026-12-14'].lunar, '11.6');
  }
  // 바뀐 일 알림: 넣은 사람(나)은 빼고 엄마·아빠에게
  assert.deepEqual(sent.map(s => s.userId).sort(), [mom.id, dad.id].sort());
  assert.match(sent[0].body, /나님이 '엄마 생신 저녁' 일정을 넣었어요 \(12월 14일\(월\) 오후 7:00\)/);
  assert.equal(sent[0].url, '/calendar/?d=2026-12-14');
  // 알림을 끈 사람은 안 받음
  await call('POST', 'calendars/update', dad, {id: family, notify: false});
  sent.length = 0;
  await call('POST', 'events/delete', mom, {id: dinner});
  assert.deepEqual(sent.map(s => s.userId), [me.id]);
  assert.match(sent[0].body, /지웠어요/);

  // 나가기: 내 화면에서만 사라지고, 마지막 관리자가 나가면 다음 사람이 관리자
  await call('POST', 'calendars/leave', mom, {id: family});
  const after = (await call('GET', 'calendars', me)).calendars.find(c => c.id === family);
  assert.equal(after.role, 'owner');
  assert.equal((await call('GET', 'calendars', mom)).calendars.some(c => c.id === family), false);
});

test('editing a repeat: only this one, this and after, or all', async () => {
  const {call, people: {me}, service} = setup();
  const {calendars: [cal]} = await call('GET', 'calendars', me);
  const {id} = await call('POST', 'events/save', me, {calendarId: cal.id, title: '주간 회의', start: '2026-12-07T10:00', end: '2026-12-07T11:00', repeat: {freq: 'weekly'}, reminders: [10]});
  const list = async () => (await call('GET', 'events', me, {from: '2026-12-01', to: '2026-12-31'})).events.map(e => `${kstDate(e.start)} ${e.title}`);
  assert.deepEqual(await list(), ['2026-12-07 주간 회의', '2026-12-14 주간 회의', '2026-12-21 주간 회의', '2026-12-28 주간 회의']);

  // 14일만 시간·제목 바꾸기 → 원래 반복에서 빠지고 새 일정
  await call('POST', 'events/save', me, {id, occurrence: at('2026-12-14T10:00'), scope: 'one', calendarId: cal.id, title: '회의 (줌)', start: '2026-12-14T14:00', end: '2026-12-14T15:00', reminders: [10]});
  assert.deepEqual(await list(), ['2026-12-07 주간 회의', '2026-12-14 회의 (줌)', '2026-12-21 주간 회의', '2026-12-28 주간 회의']);
  // 21일부터 제목 바꾸기 → 원래 반복은 20일까지
  await call('POST', 'events/save', me, {id, occurrence: at('2026-12-21T10:00'), scope: 'after', calendarId: cal.id, title: '팀 회의', start: '2026-12-21T10:00', end: '2026-12-21T11:00', repeat: {freq: 'weekly'}});
  assert.deepEqual(await list(), ['2026-12-07 주간 회의', '2026-12-14 회의 (줌)', '2026-12-21 팀 회의', '2026-12-28 팀 회의']);
  // 7일 회차에서 '모든 일정' 시각을 30분 늦추면 원래 반복 전체가 옮겨짐
  await call('POST', 'events/save', me, {id, occurrence: at('2026-12-07T10:00'), scope: 'all', calendarId: cal.id, title: '주간 회의', start: '2026-12-07T10:30', end: '2026-12-07T11:30', repeat: {freq: 'weekly', until: '2026-12-20'}});
  const moved = (await call('GET', 'events', me, {from: '2026-12-07', to: '2026-12-07'})).events[0];
  assert.equal(moved.start, at('2026-12-07T10:30'));
  assert.deepEqual(moved.reminders, []); // 이번 저장에서 알림을 비움
  // 28일 하나만 지우기
  const later = (await call('GET', 'events', me, {from: '2026-12-28', to: '2026-12-28'})).events[0];
  await call('POST', 'events/delete', me, {id: later.id, occurrence: later.at, scope: 'one'});
  assert.deepEqual(await list(), ['2026-12-07 주간 회의', '2026-12-14 회의 (줌)', '2026-12-21 팀 회의']);
  // 검색: 제목·장소·메모
  assert.deepEqual(service.search(me, '회의').events.map(e => e.title).sort(), ['주간 회의', '팀 회의', '회의 (줌)']);
  // 종일 여러 날 일정
  await call('POST', 'events/save', me, {calendarId: cal.id, title: '제주 여행', allDay: true, start: '2026-12-09', end: '2026-12-11'});
  const trip = (await call('GET', 'events', me, {from: '2026-12-10', to: '2026-12-10'})).events.find(e => e.title === '제주 여행');
  assert.equal(kstDate(trip.start), '2026-12-09');
  assert.equal(kstDate(trip.end), '2026-12-12');
  assert.throws(() => call('POST', 'events/save', me, {calendarId: cal.id, title: '거꾸로', start: '2026-12-09T10:00', end: '2026-12-09T09:00'}), /끝이 시작보다 앞/);
});

test('reminders fire once per occurrence for each person who set them', async () => {
  const {call, people: {me, mom}, module, sent, setNow} = setup({now: at('2026-12-07T08:00')});
  const {calendars: [cal]} = await call('GET', 'calendars', me);
  await call('POST', 'events/save', me, {calendarId: cal.id, title: '치과', start: '2026-12-07T15:00', end: '2026-12-07T16:00', place: '을지로', reminders: [60]});
  await call('POST', 'events/save', me, {calendarId: cal.id, title: '생일', allDay: true, start: '2026-12-08', reminders: [-540]});
  await call('GET', 'calendars', mom);
  setNow(at('2026-12-07T13:59'));
  assert.equal(await module.reminders.tick(), 0);
  setNow(at('2026-12-07T14:00'));
  assert.equal(await module.reminders.tick(), 1);
  assert.equal(sent.at(-1).title, '치과');
  assert.equal(sent.at(-1).body, '1시간 뒤 · 오후 3:00 · 을지로');
  assert.equal(await module.reminders.tick(), 0); // 같은 회차는 한 번만
  setNow(at('2026-12-08T09:00'));
  assert.equal(await module.reminders.tick(), 1);
  assert.equal(sent.at(-1).body, '오늘 · 종일');
  assert.equal(reminderBody({allDay: false, place: ''}, at('2026-12-08T09:00'), at('2026-12-07T09:00')), '내일 · 오전 9:00');
});

test('holiday response becomes a date map', () => {
  const days = parseHolidays({response: {header: {resultCode: '00'}, body: {items: {item: [
    {locdate: 20260101, dateName: '1월1일', isHoliday: 'Y'},
    {locdate: 20260302, dateName: '대체공휴일(삼일절)', isHoliday: 'Y'},
    {locdate: 20261225, dateName: '기독탄신일', isHoliday: 'Y'},
  ]}}}});
  assert.deepEqual(days, {'2026-01-01': '신정', '2026-03-02': '대체공휴일(삼일절)', '2026-12-25': '성탄절'});
  assert.deepEqual(parseHolidays({response: {header: {resultCode: '00'}, body: {items: {item: {locdate: 20261225, dateName: '기독탄신일', isHoliday: 'Y'}}}}}), {'2026-12-25': '성탄절'});
  assert.throws(() => parseHolidays({response: {header: {resultCode: '30'}}}), /코드 30/);
});

test('하루 reads dates from questions and prefetches the schedule', () => {
  const now = at('2026-12-07T09:00'); // 월요일
  const range = text => {
    const r = dateRange(text, now);
    return r && `${r.from}~${r.to}`;
  };
  assert.equal(range('오늘 일정 뭐야'), '2026-12-07~2026-12-07');
  assert.equal(range('내일 약속 있어?'), '2026-12-08~2026-12-08');
  assert.equal(range('이번 주 일정'), '2026-12-07~2026-12-13');
  assert.equal(range('다음 주 일정 알려줘'), '2026-12-14~2026-12-20');
  assert.equal(range('주말에 뭐 있어'), '2026-12-12~2026-12-13');
  assert.equal(range('금요일 일정'), '2026-12-11~2026-12-11');
  assert.equal(range('다음 주 수요일에 시간 돼?'), '2026-12-16~2026-12-16');
  assert.equal(range('12월 25일 일정'), '2026-12-25~2026-12-25');
  assert.equal(range('1월 3일 약속'), '2027-01-03~2027-01-03'); // 지난 달이면 내년
  assert.equal(range('20일 일정'), '2026-12-20~2026-12-20');
  assert.equal(range('다음 달 일정'), '2027-01-01~2027-01-31');
  assert.equal(range('그건 됐고 내일은? 오늘 일정 뭐야'), '2026-12-08~2026-12-08'); // 이번 말(앞) 먼저
  assert.equal(range('3일 동안 여행'), null);
  assert.deepEqual(calendarPrefetch({text: '일정 뭐 있어', now}), {from: '2026-12-07', to: '2026-12-13'});
  assert.equal(calendarPrefetch({text: '내일 날씨 어때', now}), null);
});

test('하루 tools add, list, update and delete events', async () => {
  const {module, people: {me}, call} = setup();
  const tool = name => module.tools.find(t => t.name === name);
  await call('GET', 'calendars', me);
  await call('POST', 'calendars/create', me, {name: '가족'});
  const added = await tool('add').run({args: {title: '치과', date: '2026-12-11', start: '15:00', place: '을지로'}, account: me});
  assert.equal(added.calendar, '내 캘린더');
  assert.equal(added.time, '15:00');
  // 알림을 말하지 않으면 알림 없음 (화면 기본값과 같음, 2026-12-08)
  assert.deepEqual((await call('GET', 'events', me, {from: '2026-12-11', to: '2026-12-11'})).events[0].reminders, []);
  await tool('add').run({args: {title: '할머니 생신', date: '2027-03-05', lunar: true, repeat: 'lunar', calendar: '가족'}, account: me});
  const list = await tool('events').run({args: {from: '2026-12-11', to: '2026-12-11'}, account: me});
  assert.equal(list.events[0].title, '치과');
  assert.equal(list.events[0].time, '15:00~16:00');
  assert.equal(list.lunar, '11.3');
  const lunar = await tool('events').run({args: {query: '할머니'}, account: me});
  assert.equal(lunar.events[0].date.slice(0, 10), toSolar(2027, 3, 5));
  assert.equal(lunar.events[0].calendar, '가족');
  await tool('update').run({args: {id: added.id, start: '16:30'}, account: me});
  const moved = await tool('events').run({args: {from: '2026-12-11'}, account: me});
  assert.equal(moved.events[0].time, '16:30~17:30');
  await tool('delete').run({args: {id: moved.events[0].id}, account: me});
  assert.equal((await tool('events').run({args: {from: '2026-12-11'}, account: me})).events.length, 0);
  assert.deepEqual(await tool('lunar').run({args: {solar: '2026-12-09'}}), {solar: '2026-12-09', lunar: '2026-11-01'});
  assert.match((await tool('calendars').run({account: me})).calendars.map(c => c.name).join(), /내 캘린더,가족/);
});

test('deleting an account hands shared calendars to the others', async () => {
  const {call, people: {mom, me}, accountStore, module} = setup();
  const admin = accountStore.createAccount({email: 'admin@test.kr', name: '관리', role: 'admin', provider: 'google', subject: 'admin'});
  const {id: family} = await call('POST', 'calendars/create', mom, {name: '가족'});
  await call('POST', 'calendars/invite', mom, {id: family, userId: me.id});
  await call('POST', 'invites/answer', me, {id: family, accept: true});
  await call('POST', 'events/save', mom, {calendarId: family, title: '김장', allDay: true, start: '2026-12-12', reminders: [-540]});
  accountStore.updateAccount(mom.id, {status: 'disabled'}, {by: admin.id});
  accountStore.deleteAccount(mom.id, {by: admin.id, cleanup: [module.removeUser]});
  const shared = (await call('GET', 'calendars', me)).calendars.find(c => c.id === family);
  assert.equal(shared.role, 'owner');
  assert.equal(shared.shared, false);
  assert.equal((await call('GET', 'events', me, {from: '2026-12-12', to: '2026-12-12'})).events[0].title, '김장');
  assert.ok(dayOfDate('2026-12-12'));
});
