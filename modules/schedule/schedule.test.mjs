import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountStore} from '../../core/account-store.mjs';
import {openDb} from '../../core/db.mjs';
import {parseLocal} from '../calendar/recur.mjs';
import {createScheduleModule} from './index.mjs';
import {LIMIT, nextTime, repeatText, whenText} from './service.mjs';
import {schedulePrefetch} from './tools.mjs';

// 예약 모듈: 시각 계산, 만들기 규칙, 때가 되면 알림, 켜고 끄기·지우기, 하루 도구

const at = text => parseLocal(text); // 'YYYY-MM-DDTHH:MM' 한국 시각
const MINUTE = 60e3;

function setup({now = at('2026-12-11T10:00')} = {}) { // 금요일
  const db = openDb(':memory:');
  const accountStore = createAccountStore(db);
  const make = (name, features = ['schedule'], role = 'member') => accountStore.createAccount({email: `${name}@test.kr`, name, role, features, provider: 'google', subject: name});
  make('관리자', [], 'admin');
  const people = {me: make('나'), mom: make('엄마'), guest: make('손님', ['weather'])};
  const sent = [];
  let clock = now;
  const module = createScheduleModule({
    db, accounts: {get: id => accountStore.getAccount(id)},
    notify: async (userId, message) => { sent.push({userId, ...message}); return 1; },
    now: () => clock, log: {error() {}},
  });
  const tool = (name, account, args = {}) => module.tools.find(t => t.name === name).run({args, account});
  return {db, module, service: module.service, people, sent, tool, accountStore, setNow: t => { clock = t; }};
}

test('repeat rules find the next time and read naturally', () => {
  const friday10 = at('2026-12-11T10:00');
  assert.equal(nextTime({freq: 'daily', clock: 7 * 60}, friday10), at('2026-12-12T07:00'));
  assert.equal(nextTime({freq: 'daily', clock: 18 * 60}, friday10), at('2026-12-11T18:00'));
  assert.equal(nextTime({freq: 'weekly', clock: 8 * 60, days: [1, 2, 3, 4, 5]}, friday10), at('2026-12-14T08:00'), '평일: 금요일 8시는 지났으니 월요일');
  assert.equal(nextTime({freq: 'weekly', clock: 8 * 60, days: [1]}, at('2026-12-14T08:00')), at('2026-12-21T08:00'), '방금 울린 시각 다음');
  assert.equal(nextTime({freq: 'monthly', clock: 9 * 60, day: 31}, friday10), at('2026-12-31T09:00'));
  assert.equal(nextTime({freq: 'monthly', clock: 9 * 60, day: 31}, at('2027-01-31T09:00')), at('2027-03-31T09:00'), '31일이 없는 달은 건너뜀');

  assert.equal(repeatText({freq: 'daily', clock: 7 * 60}), '매일 07:00');
  assert.equal(repeatText({freq: 'weekly', clock: 7 * 60 + 30, days: [5, 1, 3, 2, 4]}), '평일 07:30');
  assert.equal(repeatText({freq: 'weekly', clock: 8 * 60, days: [0, 6]}), '주말 08:00');
  assert.equal(repeatText({freq: 'weekly', clock: 8 * 60, days: [3, 1]}), '매주 월·수 08:00');
  assert.equal(repeatText({freq: 'monthly', clock: 9 * 60, day: 15}), '매월 15일 09:00');
  assert.equal(whenText(at('2026-12-11T18:30'), friday10), '오늘 18:30');
  assert.equal(whenText(at('2026-12-12T07:00'), friday10), '내일 07:00');
  assert.equal(whenText(at('2026-12-15T09:05'), friday10), '12/15(화) 09:05');
});

test('creating a schedule works out the time on the server', () => {
  const {service, people} = setup();
  const now = at('2026-12-11T10:00');
  assert.equal(service.create(people.me, {text: '  빨래  꺼내기 ', inMinutes: 20}).at, now + 20 * MINUTE);
  assert.equal(service.create(people.me, {text: '약 먹기', time: '18:30'}).when, '오늘 18:30');
  assert.equal(service.create(people.me, {text: '우산 챙기기', time: '07:00'}).when, '내일 07:00', '이미 지난 시각이면 내일');
  assert.equal(service.create(people.me, {text: '병원', time: '09:00', date: '2026-12-15'}).when, '12/15(화) 09:00');
  const weekly = service.create(people.me, {text: '분리수거', time: '08:00', repeat: 'weekly', days: ['월']});
  assert.deepEqual([weekly.repeat, weekly.when], ['매주 월 08:00', '12/14(월) 08:00']);
  assert.equal(service.create(people.me, {text: '출근 준비', time: '07:00', repeat: 'weekdays'}).repeat, '평일 07:00');
  assert.equal(service.create(people.me, {text: '운동', time: '21:00', repeat: 'weekly'}).repeat, '매주 금 21:00', '요일을 안 주면 오늘 요일');
  assert.equal(service.create(people.me, {text: '월세', time: '09:00', repeat: 'monthly', date: '2026-12-25'}).repeat, '매월 25일 09:00');
  assert.equal(service.list(people.me).items[0].text, '빨래 꺼내기', '빨리 울릴 것부터');

  const bad = input => assert.throws(() => service.create(people.me, input), error => error.status === 400);
  bad({text: '', inMinutes: 5});
  bad({text: '가'.repeat(201), inMinutes: 5});
  bad({text: '언제?'});
  bad({text: '시각', time: '25:00'});
  bad({text: '지난 날', time: '09:00', date: '2026-12-10'});
  bad({text: '날짜', time: '09:00', date: '12월 15일'});
  bad({text: '0분', inMinutes: 0});
  bad({text: '반복', inMinutes: 10, repeat: 'daily'});
  bad({text: '요일', time: '08:00', repeat: 'weekly', days: ['달']});
  bad({text: '너무 멀리', time: '09:00', date: '2028-01-01'});
});

test('due schedules are sent once, repeats move on, late ones are skipped', async () => {
  const {service, people, sent, setNow, accountStore} = setup();
  const once = service.create(people.me, {text: '빨래 꺼내기', inMinutes: 20});
  const weekly = service.create(people.me, {text: '분리수거', time: '08:00', repeat: 'weekly', days: ['월']});
  service.create(people.mom, {text: '엄마 약', time: '10:10'});

  setNow(at('2026-12-11T10:09'));
  assert.equal(await service.tick(), 0);
  setNow(at('2026-12-11T10:10') + 5000);
  assert.equal(await service.tick(), 1);
  setNow(at('2026-12-11T10:20') + 5000);
  assert.equal(await service.tick(), 1);
  assert.deepEqual(sent.map(s => [s.userId, s.title, s.body, s.url]).sort(), [
    [people.me.id, '빨래 꺼내기', '예약 알림 · 오늘 10:20', '/schedule/'],
    [people.mom.id, '엄마 약', '예약 알림 · 오늘 10:10', '/schedule/'],
  ].sort());
  assert.notEqual(sent[0].tag, sent[1].tag);
  assert.equal(await service.tick(), 0, '한 번만');
  const mine = service.list(people.me).items;
  assert.deepEqual(mine.map(i => [i.text, i.done, i.enabled]), [['분리수거', false, true], ['빨래 꺼내기', true, false]]);

  // 반복: 월요일 8시에 울리고 다음 주로
  setNow(at('2026-12-14T08:00') + 1000);
  assert.equal(await service.tick(), 1);
  assert.equal(sent.at(-1).body, '예약 알림 · 매주 월 08:00');
  assert.equal(service.list(people.me).items.find(i => i.id === weekly.id).when, '12/21(월) 08:00');
  assert.equal(service.list(people.me).items.some(i => i.id === once.id), false, '끝난 예약은 하루 뒤 목록에서 사라짐');

  // 서버가 꺼져 있다 켜짐: 10분 넘게 지난 것은 안 보내고 다음으로만 넘김
  setNow(at('2026-12-21T08:30'));
  assert.equal(await service.tick(), 0);
  assert.equal(service.list(people.me).items.find(i => i.id === weekly.id).when, '12/28(월) 08:00');

  // 권한이 없어진 계정에는 안 보냄
  accountStore.updateAccount(people.me.id, {features: ['weather']}, {by: people.mom.id});
  setNow(at('2026-12-28T08:00'));
  assert.equal(await service.tick(), 0);
  assert.equal(sent.length, 3);
});

test('turning off, turning on again and deleting — only your own', async () => {
  const {service, people, sent, setNow} = setup();
  const daily = service.create(people.me, {text: '물 마시기', time: '11:00', repeat: 'daily'});
  const once = service.create(people.me, {text: '전화하기', time: '11:30'});
  assert.throws(() => service.setEnabled(people.mom, {id: daily.id, enabled: false}), error => error.status === 404);
  assert.throws(() => service.remove(people.mom, {id: daily.id}), error => error.status === 404);

  service.setEnabled(people.me, {id: daily.id, enabled: false});
  service.setEnabled(people.me, {id: once.id, enabled: false});
  setNow(at('2026-12-11T12:00'));
  assert.equal(await service.tick(), 0, '꺼 둔 예약은 안 울림');
  assert.equal(sent.length, 0);
  assert.equal(service.setEnabled(people.me, {id: daily.id, enabled: true}).when, '내일 11:00', '다시 켜면 다음 때부터');
  assert.throws(() => service.setEnabled(people.me, {id: once.id, enabled: true}), /이미 지난 예약/);
  assert.deepEqual(service.remove(people.me, {id: once.id}), {ok: true, text: '전화하기'});
  assert.equal(service.list(people.me).items.length, 1);

  for (let i = 1; i < LIMIT; i += 1) service.create(people.me, {text: `예약 ${i}`, inMinutes: i});
  assert.throws(() => service.create(people.me, {text: '하나 더', inMinutes: 5}), /30개까지/);
});

test('changing a schedule: text only, or the whole time', async () => {
  const {service, people, tool, setNow} = setup();
  const once = service.create(people.me, {text: '빨래 꺼내기', inMinutes: 20});
  const weekly = service.create(people.me, {text: '분리수거', time: '08:00', repeat: 'weekly', days: ['월']});
  assert.deepEqual(weekly.rule, {freq: 'weekly', clock: 480, days: [1]}, '화면이 고치기 시트를 채울 규칙');

  const renamed = service.update(people.me, {id: once.id, text: ' 건조기  돌리기 '});
  assert.deepEqual([renamed.text, renamed.when], ['건조기 돌리기', '오늘 10:20'], '글만 주면 때는 그대로');
  assert.equal(service.update(people.me, {id: once.id, time: '21:00'}).when, '오늘 21:00');
  assert.equal(service.update(people.me, {id: once.id, inMinutes: 5}).when, '오늘 10:05');
  const moved = service.update(people.me, {id: weekly.id, time: '07:30', repeat: 'weekly', days: ['수', '금']});
  assert.deepEqual([moved.text, moved.repeat, moved.when], ['분리수거', '매주 수·금 07:30', '12/16(수) 07:30']);
  assert.equal(service.update(people.me, {id: weekly.id, time: '09:00', repeat: 'none', date: '2026-12-20'}).repeat, undefined, '반복을 없앰');

  service.setEnabled(people.me, {id: weekly.id, enabled: false});
  assert.equal(service.update(people.me, {id: weekly.id, text: '재활용'}).enabled, true, '고치면 다시 켜짐');
  const viaTool = await tool('update', people.me, {id: once.id, text: '빨래', inMinutes: 30});
  assert.deepEqual([viaTool.ok, viaTool.text, viaTool.when], [true, '빨래', '오늘 10:30']);

  assert.throws(() => service.update(people.mom, {id: once.id, text: '남의 것'}), error => error.status === 404);
  assert.throws(() => service.update(people.me, {id: once.id, text: ''}), error => error.status === 400);
  assert.throws(() => service.update(people.me, {id: once.id, time: '09:00', date: '2026-12-01'}), /이미 지난 시각/);
  assert.throws(() => service.update(people.me, {id: once.id, repeat: 'daily'}), error => error.status === 400, '때를 바꾸려면 시각이 있어야');
  setNow(at('2026-12-11T10:31'));
  await service.tick();
  assert.throws(() => service.update(people.me, {id: once.id, text: '끝난 것'}), /이미 끝난 예약/);
});

test('haru tools: add, list, delete and prefetch', async () => {
  const {module, people, tool} = setup();
  assert.deepEqual(module.tools.map(t => t.name), ['add', 'list', 'update', 'delete', 'pause', 'briefing_add', 'briefing_list', 'briefing_update', 'briefing_delete', 'watch_add', 'watch_list', 'watch_update', 'watch_delete', 'nudge']);
  const added = await tool('add', people.me, {text: '빨래 꺼내기', inMinutes: 20});
  assert.deepEqual([added.ok, added.text, added.when], [true, '빨래 꺼내기', '오늘 10:20']);
  const repeat = await tool('add', people.me, {text: '분리수거', time: '08:00', repeat: 'weekly', days: ['월']});
  assert.deepEqual([repeat.when, repeat.next], ['매주 월 08:00', '12/14(월) 08:00']);
  const list = await tool('list', people.me);
  assert.equal(list.now, '2026-12-11 10:00');
  assert.deepEqual(list.schedules.map(s => [s.text, s.when, s.repeat]), [['빨래 꺼내기', '오늘 10:20', undefined], ['분리수거', '12/14(월) 08:00', '매주 월 08:00']]);
  assert.equal((await tool('list', people.mom)).schedules.length, 0, '남의 예약은 안 보임');
  await tool('delete', people.me, {id: added.id});
  assert.equal((await tool('list', people.me)).schedules.length, 1);

  assert.deepEqual(schedulePrefetch({text: '걸어 둔 예약 뭐 있어?'}), {});
  assert.deepEqual(schedulePrefetch({text: '빨래 알림 취소해 줘'}), {});
  assert.equal(schedulePrefetch({text: '20분 뒤에 빨래 꺼내라고 알려 줘'}), null);
  assert.equal(schedulePrefetch({text: '오늘 날씨 어때'}), null);
});

test('routes and account removal', async () => {
  const {module, people, db} = setup();
  module.service.create(people.me, {text: '빨래', inMinutes: 5});
  const route = (method, path) => module.routes.find(r => r.method === method && r.path === path);
  const {items, limit} = route('GET', 'list').handle({account: people.me});
  assert.deepEqual([items.length, limit], [1, LIMIT]);
  assert.equal(route('POST', 'toggle').handle({account: people.me, body: {id: items[0].id, enabled: false}}).enabled, false);
  // 화면의 '새 예약'도 같은 규칙
  const made = route('POST', 'create').handle({account: people.me, body: {text: '분리수거', time: '08:00', repeat: 'weekly', days: ['월', '목']}});
  assert.deepEqual([made.repeat, made.when], ['매주 월·목 08:00', '12/14(월) 08:00']);
  assert.throws(() => route('POST', 'create').handle({account: people.me, body: {text: '', time: '08:00'}}), error => error.status === 400);
  module.removeUser(people.me.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM schedules').get().n, 0);
  assert.equal(module.routes.every(r => !r.access), true, '모든 경로가 기본 권한(feature:schedule)');
});

test('전부 멈춤: 멈춘 동안에는 울리지 않고 다음 때로 넘기고, 다시 켜면 그 뒤부터 울림 (계정마다 따로)', async () => {
  const {module, service, people, sent, tool, setNow} = setup();
  service.create(people.me, {text: '빨래 꺼내기', inMinutes: 20});
  const weekly = service.create(people.me, {text: '분리수거', time: '08:00', repeat: 'weekly', days: ['월']});
  service.create(people.mom, {text: '엄마 약', inMinutes: 20});
  const route = (method, path) => module.routes.find(r => r.method === method && r.path === path).handle;

  assert.deepEqual(route('GET', 'pause')({account: people.me}), {paused: false});
  assert.deepEqual(route('POST', 'pause')({account: people.me, body: {paused: true}}), {paused: true});
  assert.equal(service.list(people.me).paused, true);
  assert.equal(service.list(people.mom).paused, undefined);
  assert.equal(module.briefings.list(people.me).paused, true);

  setNow(at('2026-12-11T10:20') + 5000);
  assert.equal(await service.tick(), 1, '엄마 것만');
  assert.deepEqual(sent.map(s => s.userId), [people.mom.id]);
  setNow(at('2026-12-14T08:00') + 1000);
  assert.equal(await service.tick(), 0);
  assert.equal(service.list(people.me).items.find(i => i.id === weekly.id).when, '12/21(월) 08:00', '걸어 둔 예약은 그대로, 다음 때로만');

  assert.deepEqual(await tool('pause', people.me, {paused: false}), {paused: false});
  assert.equal(service.list(people.me).paused, undefined);
  setNow(at('2026-12-21T08:00') + 1000);
  assert.equal(await service.tick(), 1);
  assert.equal(sent.at(-1).title, '분리수거');
});
