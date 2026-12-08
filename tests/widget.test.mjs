import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {ApiError} from '../core/errors.mjs';
import {createWidgetRoutes, WIDGET_COLORS, WIDGET_SCOPE} from '../core/widget.mjs';
import {createCalendarModule} from '../modules/calendar/index.mjs';
import {parseLocal} from '../modules/calendar/recur.mjs';

// 휴대폰 홈 화면 위젯용 주소 (/api/widget/...): 위젯 전용 토큰, 그리기 좋게 계산한 달력

const quiet = {log() {}, error() {}};

function setup() {
  const db = openDb(':memory:');
  const store = createAccountStore(db);
  const make = (name, features) => store.createAccount({email: `${name}@test.kr`, name, role: 'member', features, provider: 'google', subject: name});
  const me = make("나", ["calendar"]);
  const guest = make("손님", ["weather"]);
  const clock = parseLocal('2026-12-08T10:00');
  const calendar = createCalendarModule({
    env: {}, db, fetchJson: async () => { throw new Error('no network'); },
    accounts: {get: id => store.getAccount(id), list: () => store.listAccounts()},
    notify: async () => 1, now: () => clock, holidaysFile: null, log: quiet,
  });
  const routes = createWidgetRoutes({db, calendar, now: () => clock});
  const route = (method, path) => routes.find(r => r.method === method && r.path === path);
  const view = (token, query = '') => route('GET', '/api/widget/calendar').handle({
    req: {headers: token ? {authorization: `Bearer ${token}`} : {}}, url: new URL(`http://haru/api/widget/calendar${query}`),
  });
  const makeToken = account => route('POST', '/api/widget/token').handle({account, body: {name: '내 아이폰'}});
  return {store, me, guest, calendar, route, view, makeToken};
}

test('the widget reads a ready-to-draw month with its own token only', async () => {
  const {store, me, calendar, route, view, makeToken} = setup();
  const {service} = calendar;
  const mine = service.overview(me).calendars[0].id;
  const work = service.createCalendar(me, {name: '업무', color: 'blue'}).id;
  const secret = service.createCalendar(me, {name: '숨김', color: 'red'}).id;
  service.updateCalendar(me, {id: secret, hidden: true});
  await service.saveEvent(me, {calendarId: mine, title: '아침 운동', start: '2026-12-08T07:00', end: '2026-12-08T08:00'}); // 이미 끝남
  await service.saveEvent(me, {calendarId: mine, title: '점심', start: '2026-12-08T12:00', end: '2026-12-08T13:00', color: 'orange', memo: '비밀 메모', place: '어딘가'});
  await service.saveEvent(me, {calendarId: work, title: '출장', allDay: true, start: '2026-12-09', end: '2026-12-11'});
  await service.saveEvent(me, {calendarId: secret, title: '숨긴 일정', start: '2026-12-08T15:00', end: '2026-12-08T16:00'});

  const {token} = makeToken(me);
  const data = await view(token);
  assert.equal(data.title, '12월');
  assert.equal(data.year, 2026);
  assert.equal(data.weeks.length, 5);
  assert.ok(data.weeks.every(week => week.length === 7));
  const days = data.weeks.flat();
  const day = n => days.find(d => d.n === n && !d.other);
  assert.equal(day(8).today, true);
  assert.equal(days.filter(d => d.today).length, 1);
  assert.equal(day(6).tone, 'sun');
  assert.equal(day(5).tone, 'sat');
  assert.equal(day(10).dots.length, 1, '여러 날 일정은 걸친 날마다 점');
  assert.equal(day(12).dots.length, 0);
  assert.equal(day(8).dots.includes('red'), false, '숨긴 캘린더는 뺌');
  assert.ok(day(8).dots.includes('orange'));
  assert.equal(days[0].other, true, '11월 29일');

  assert.deepEqual(data.upcoming.map(e => [e.day, e.time, e.title]), [['오늘', '12:00', '점심'], ['내일', '~12.11', '출장']]);
  assert.equal(data.upcoming[0].color, 'orange');
  assert.equal(JSON.stringify(data).includes('비밀 메모'), false, '메모·장소는 안 보냄');
  assert.equal(JSON.stringify(data).includes('어딘가'), false);
  assert.deepEqual(data.colors, WIDGET_COLORS);

  assert.equal((await view(token, '?month=2027-01')).title, '1월');

  // 토큰 없음·다른 용도 토큰·끊은 토큰은 못 읽음
  await assert.rejects(view(''), error => error instanceof ApiError && error.status === 401);
  const siri = store.createDeviceToken(me.id, {name: '시리', scopes: ['siri']});
  await assert.rejects(view(siri.token), error => error.status === 401);
  const list = route('GET', '/api/widget/tokens').handle({account: me}).tokens;
  assert.equal(list.length, 1, '다른 용도 토큰은 목록에 안 나옴');
  assert.equal(JSON.stringify(list).includes(token), false, '원문은 다시 안 줌');
  assert.equal(store.findDeviceToken(token).scopes.includes(WIDGET_SCOPE), true);
  route('POST', '/api/widget/revoke').handle({account: me, body: {id: list[0].id}});
  await assert.rejects(view(token), error => error.status === 401);
});

test('widget tokens need the calendar feature and stop at five', async () => {
  const {store, me, guest, route, view, makeToken} = setup();
  assert.throws(() => makeToken(guest), error => error.status === 403);
  // 캘린더 권한이 없는 계정의 위젯 토큰으로는 못 읽음 (토큰을 만든 뒤 권한이 빠진 경우)
  const stale = store.createDeviceToken(guest.id, {name: '옛 위젯', scopes: ['widget']});
  await assert.rejects(view(stale.token), error => error.status === 403);
  for (let i = 0; i < 5; i++) makeToken(me);
  assert.throws(() => makeToken(me), error => error.status === 400);
  assert.throws(() => route('POST', '/api/widget/revoke').handle({account: guest, body: {id: 'nope'}}), error => error.status === 404);
});

test('widget colours match the calendar colours in style.css', async () => {
  const css = await readFile(new URL('../public/style.css', import.meta.url), 'utf8');
  for (const [name, [light, dark]] of Object.entries(WIDGET_COLORS)) {
    const found = css.match(new RegExp(`--cal-${name}:\\s*light-dark\\((#[0-9a-f]{6}),\\s*(#[0-9a-f]{6})\\)`));
    assert.ok(found, name);
    assert.deepEqual([found[1], found[2]], [light, dark], name);
  }
});

test('the Scriptable script has the address and token slots the settings screen fills', async () => {
  const script = await readFile(new URL('../public/settings/widget/haru-calendar.js', import.meta.url), 'utf8');
  assert.equal(script.split('__HARU_URL__').length, 2);
  assert.equal(script.split('__HARU_TOKEN__').length, 2);
  assert.match(script, /\/api\/widget\/calendar/);
  assert.match(script, /Script\.setWidget\(widget\)/);
});
