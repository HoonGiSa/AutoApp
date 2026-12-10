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
  // 큰 위젯의 칸 안 제목: 그날 걸친 일정 (숨긴 캘린더 제외, 이미 끝난 일정도 달력엔 남음)
  assert.deepEqual(day(8).events.map(e => e.t), ['아침 운동', '점심']);
  assert.deepEqual(day(10).events, [{t: '출장', c: 'blue', bar: true}]);
  assert.equal(day(8).events[1].bar, false);
  assert.equal(day(8).more, 0);
  // 주마다 일정 줄: 여러 날 일정은 한 줄로 이어짐 (12월 6일 주: 8일 화 = 2번째 칸, 출장 9~11일 = 3칸)
  assert.equal(data.bars.length, data.weeks.length);
  assert.deepEqual(data.bars[1].lanes, [
    [{from: 2, span: 1, t: '아침 운동', c: data.bars[1].lanes[0][0].c, bar: false}, {from: 3, span: 3, t: '출장', c: 'blue', bar: true}],
    [{from: 2, span: 1, t: '점심', c: 'orange', bar: false}],
  ]);
  assert.deepEqual(data.bars[1].hidden, [0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(data.bars[0].lanes, []);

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
  // 붙여 넣는 스크립트는 그리는 코드를 하루에서 받아 실행 → 모양을 고쳐도 다시 붙여 넣지 않음
  assert.match(script, /haru-calendar-draw\.js/);
  const draw = await readFile(new URL('../public/settings/widget/haru-calendar-draw.js', import.meta.url), 'utf8');
  assert.match(draw, /Script\.setWidget\(widget\)/);
  assert.equal(/__HARU_/.test(draw), false, '그리는 코드에는 주소·토큰 자리가 없음(붙여 넣은 쪽이 넘김)');
});

// 그리는 코드를 가짜 Scriptable로 돌려 봄 (폰 없이 잡을 수 있는 실수: 없는 함수·빈 자료에서 오류)
test('the widget drawing code runs for every size against a fake Scriptable', async () => {
  const draw = await readFile(new URL('../public/settings/widget/haru-calendar-draw.js', import.meta.url), 'utf8');
  assert.match(draw, /\/api\/widget\/calendar/);
  const {view, makeToken, me, calendar} = setup();
  const mine = calendar.service.overview(me).calendars[0].id;
  for (let i = 0; i < 6; i++) await calendar.service.saveEvent(me, {calendarId: mine, title: `일정 ${i}`, start: `2026-12-09T1${i}:00`, end: `2026-12-09T1${i}:30`});
  await calendar.service.saveEvent(me, {calendarId: mine, title: '여행', allDay: true, start: '2026-12-09', end: '2026-12-11'});
  const data = await view(makeToken(me).token);

  const texts = [];
  const stack = () => {
    const node = {
      addStack: () => stack(), addSpacer() {}, setPadding() {}, layoutVertically() {}, layoutHorizontally() {}, centerAlignContent() {},
      addText(value) { texts.push(value); return {}; },
    };
    return node;
  };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const names = ['HARU_URL', 'TOKEN', 'FileManager', 'Request', 'Color', 'Font', 'Size', 'ListWidget', 'Device', 'Script', 'config', 'DrawContext', 'Path', 'Point'];
  for (const family of ['small', 'medium', 'large', 'extraLarge']) {
    for (const answer of [data, {error: '위젯 토큰이 맞지 않아요.'}]) {
      texts.length = 0;
      let set = null;
      let strokes = 0;
      const fake = {
        FileManager: {local: () => ({joinPath: (a, b) => `${a}/${b}`, cacheDirectory: () => '/cache', writeString() {}, fileExists: () => false, readString: () => ''})},
        Request: class { async loadJSON() { return answer; } },
        Color: class { static dynamic(a, b) { return [a, b]; } },
        Font: {systemFont: n => n, boldSystemFont: n => n},
        Size: class { constructor(w, h) { assert.ok(w > 0 && h > 0, `크기 ${w}×${h}`); } },
        // 경계선 그리기: 선 수를 셈 (주 사이 가로줄)
        DrawContext: class { setStrokeColor() {} setLineWidth() {} addPath() {} strokePath() { strokes += 1; } getImage() { return {image: true}; } },
        Path: class { move() {} addLine() {} },
        Point: class { constructor(x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0, `점 ${x},${y}`); } },
        ListWidget: function ListWidget() { return stack(); },
        Device: {screenSize: () => ({width: 393, height: 852}), isPad: () => false},
        Script: {setWidget(widget) { set = widget; }, complete() {}},
        config: {widgetFamily: family, runsInWidget: true},
      };
      await new AsyncFunction(...names, draw)('https://haru.test', 'haru_x', ...names.slice(2).map(name => fake[name]));
      assert.ok(set, `${family} 위젯을 넘김`);
      if (!answer.error && (family === 'large' || family === 'extraLarge')) assert.equal(strokes, data.weeks.length + 1, '큰 달력에 주 사이 가로줄');
      else assert.equal(strokes, 0);
      if (answer.error) assert.ok(texts.includes(answer.error));
      else if (family === 'large' || family === 'extraLarge') {
        if (family === 'extraLarge') assert.ok(texts.includes('오늘') || texts.includes('내일'), '달력 아래 오늘·다가오는 일정');
        assert.ok(texts.includes('여행'), '칸 안에 일정 제목');
        assert.ok(texts.some(t => /^\+\d+$/.test(t)), '넘치는 날은 +n');
      } else assert.ok(texts.includes('여행'), '다가오는 일정');
    }
  }
});

test('the Android widget page reads its token from the address fragment', async () => {
  const {tokenFromHash} = await import('../public/widget/calendar/widget-page.js');
  const token = `haru_${'a'.repeat(43)}`;
  assert.equal(tokenFromHash(`#t=${token}`), token);
  assert.equal(tokenFromHash(''), '');
  assert.equal(tokenFromHash('#t=<script>'), '');
  assert.equal(tokenFromHash('#t=other_token'), '');
  const html = await readFile(new URL('../public/widget/calendar/index.html', import.meta.url), 'utf8');
  assert.match(html, /href="\/calendar\/"/, '누르면 하루 캘린더 (안드로이드는 설치한 앱이 엶)');
  assert.equal(html.includes('shell.js'), false, '하단 탭·로그인 확인 없음');
});

test('a week lays events out in lanes: one bar across the days it spans, cut at the week edge, extras counted', async () => {
  const {weekLanes} = await import('../core/widget.mjs');
  const {weekRows} = await import('../public/widget/calendar/widget-page.js');
  const DAY = 86400000;
  const KST = 9 * 3600000;
  const week = 20000 - ((20000 + 4) % 7); // 어느 일요일(날 번호)
  const allDay = (title, from, to) => ({title, color: 'blue', allDay: true, start: (week + from) * DAY - KST, end: (week + to + 1) * DAY - KST});
  const timed = (title, day, hour) => ({title, color: 'red', allDay: false, start: (week + day) * DAY - KST + hour * 3600000, end: (week + day) * DAY - KST + (hour + 1) * 3600000});
  const events = [allDay('여행', -2, 2), allDay('출장', 2, 4), timed('회의', 2, 10), timed('점심', 2, 12), timed('병원', 2, 15), timed('운동', 2, 19)];
  const {lanes, hidden} = weekLanes(events, week, event => event.color);
  assert.deepEqual(lanes[0], [{from: 0, span: 3, t: '여행', c: 'blue', bar: true}], '지난주에 시작한 일정은 이번 주 첫 칸부터 한 줄로');
  assert.deepEqual(lanes[1], [{from: 2, span: 3, t: '출장', c: 'blue', bar: true}], '겹치는 날이 있으면 다음 줄');
  assert.deepEqual(lanes.slice(2).map(lane => lane[0].t), ['회의', '점심']);
  assert.deepEqual(hidden, [0, 0, 2, 0, 0, 0, 0], '줄에 못 들어간 일정은 그날 수로');

  const days = Array.from({length: 7}, () => ({}));
  assert.equal(weekRows(days, {lanes, hidden}, 5).lanes.length, 4);
  assert.deepEqual(weekRows(days, {lanes, hidden}, 5).more, [0, 0, 2, 0, 0, 0, 0]);
  const tight = weekRows(days, {lanes, hidden}, 3);
  assert.deepEqual([tight.lanes.length, tight.more], [2, [0, 0, 4, 0, 0, 0, 0]], '칸이 낮으면 마지막 줄은 +n');
  const one = weekRows(days, {lanes, hidden}, 1);
  assert.deepEqual([one.lanes.length, one.more], [1, null], '한 줄뿐이면 +n 대신 일정 하나');
  // 예전에 받아 둔 자료(bars 없음)는 날마다의 events로
  const old = weekRows([{events: [{t: '가', c: 'red', bar: false}], more: 1}, ...days.slice(1)], undefined, 3);
  assert.deepEqual([old.lanes[0][0], old.more[0]], [{from: 0, span: 1, t: '가', c: 'red', bar: false}, 1]);
});
