import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountStore} from '../../core/account-store.mjs';
import {openDb} from '../../core/db.mjs';
import {ApiError} from '../../core/errors.mjs';
import {parseLocal} from '../calendar/recur.mjs';
import {ITEMS_MAX, ONCE_MAX, SLOTS_MAX} from './briefing-service.mjs';
import {briefingPrefetch} from './briefing-tools.mjs';
import {createScheduleModule} from './index.mjs';

// 브리핑: 시간대에 부탁 담기, 개수 제한, 때가 되면 하루에게 한 번에 묻고 알림 하나, 하루 도구

const at = text => parseLocal(text); // 'YYYY-MM-DDTHH:MM' 한국 시각

function setup({now = at('2026-12-11T10:00')} = {}) { // 금요일
  const db = openDb(':memory:');
  const accountStore = createAccountStore(db);
  const make = (name, features, role = 'member') => accountStore.createAccount({email: `${name}@test.kr`, name, role, features, provider: 'google', subject: name});
  const admin = make('관리자', [], 'admin');
  const people = {me: make('나', ['schedule', 'hunbis']), mom: make('엄마', ['schedule']), kid: make('아이', ['schedule', 'hunbis'])};
  const sent = [];
  const asked = [];
  const state = {busy: 0, answer: {ok: true, text: '오늘은 맑고 일정은 없어요.', conversationId: 'conv-1'}};
  let clock = now;
  const module = createScheduleModule({
    db, accounts: {get: id => accountStore.getAccount(id)},
    notify: async (userId, message) => { sent.push({userId, ...message}); return 1; },
    now: () => clock, log: {error() {}}, wait: async () => {},
  });
  const brief = async input => {
    if (state.busy > 0) { state.busy -= 1; throw new ApiError(409, '답하는 중'); }
    asked.push({user: input.account.id, text: input.text, title: input.title, conversationId: input.conversationId, shared: input.shared});
    return state.answer;
  };
  const tool = (name, account, args = {}) => module.tools.find(t => t.name === name).run({args, account});
  const grant = (account, features) => { accountStore.updateAccount(account.id, {features}, {by: admin.id}); return accountStore.getAccount(account.id); };
  return {db, module, service: module.briefings, people, sent, asked, state, brief, tool, grant, accountStore, setNow: t => { clock = t; }};
}

test('briefing needs Haru: no briefer or no permission means no briefing', () => {
  const {service, module, people, brief} = setup();
  assert.throws(() => service.create(people.me, {text: '날씨 알려 줘', time: '11:00'}), /하루/);
  assert.equal(service.list(people.me).allowed, false);
  module.setBriefer(brief);
  assert.throws(() => service.create(people.mom, {text: '날씨 알려 줘', time: '11:00'}), /하루/);
  assert.deepEqual([service.list(people.mom).allowed, service.list(people.me).allowed], [false, true]);
  assert.deepEqual(service.list(people.me).limits, {slots: SLOTS_MAX, once: ONCE_MAX, items: ITEMS_MAX});
});

test('a slot holds several requests; the same time adds to the slot', async () => {
  const {service, module, people, brief, tool} = setup();
  module.setBriefer(brief);
  const {me, kid} = people;
  const morning = await tool('briefing_add', me, {items: ['오늘 날씨 알려 줘'], time: '07:00', repeat: 'daily'});
  assert.deepEqual([morning.name, morning.items, morning.when, morning.next], ['아침 브리핑', ['오늘 날씨 알려 줘'], '매일 07:00', '내일 07:00']);
  const more = await tool('briefing_add', me, {items: ['오늘 일정 알려 줘', '오늘 날씨 알려 줘'], time: '07:00', repeat: 'daily'});
  assert.deepEqual([more.id, more.merged, more.items], [morning.id, true, ['오늘 날씨 알려 줘', '오늘 일정 알려 줘']], '같은 부탁은 한 번만');
  assert.equal(service.list(me).slots.length, 1);
  assert.throws(() => service.create(me, {items: ['a', 'b', 'c', 'd'], time: '07:00', repeat: 'daily'}), /부탁이 이미 2개/);
  assert.throws(() => service.create(me, {items: Array.from({length: ITEMS_MAX + 1}, (_, i) => `부탁 ${i}`), time: '09:00', repeat: 'daily'}), /부탁은 5개까지/);
  assert.throws(() => service.create(me, {items: ['  '], time: '09:00'}), /무엇을 부탁/);

  // 고치기: 부탁 목록·때. 자동으로 지은 이름은 시각을 따라가고, 지은 이름은 그대로
  const moved = service.update(me, {id: morning.id, items: ['오늘 일정 알려 줘', '출근길 교통 알려 줘'], time: '19:30', repeat: 'weekdays'});
  assert.deepEqual([moved.name, moved.items, moved.repeat], ['저녁 브리핑', ['오늘 일정 알려 줘', '출근길 교통 알려 줘'], '평일 19:30']);
  const named = service.update(me, {id: morning.id, name: '퇴근 전'});
  assert.deepEqual([named.name, named.items.length], ['퇴근 전', 2]);
  assert.equal(service.update(me, {id: morning.id, time: '07:30', repeat: 'daily'}).name, '퇴근 전');
  assert.throws(() => service.update(kid, {id: morning.id, name: '남의 것'}), /찾지 못했/);

  const listed = await tool('briefing_list', me);
  assert.deepEqual(listed.slots.map(s => [s.name, s.items, s.when]), [['퇴근 전', ['오늘 일정 알려 줘', '출근길 교통 알려 줘'], '매일 07:30']]);
  assert.deepEqual(listed.once, []);

  // 켜고 끄기, 지우기
  assert.equal(service.setEnabled(me, {id: morning.id, enabled: false}).enabled, false);
  assert.equal((await tool('briefing_list', me)).slots[0].off, true);
  assert.deepEqual(await tool('briefing_delete', me, {id: morning.id}), {ok: true, name: '퇴근 전'});
  assert.equal(service.list(me).slots.length, 0);
  assert.equal(briefingPrefetch({text: '아침 브리핑에 미세먼지도 넣어 줘'}) !== null, true);
  assert.equal(briefingPrefetch({text: '오늘 날씨 어때'}), null);
});

test('five slots and five one-offs, counted apart', () => {
  const {service, module, people, brief} = setup();
  module.setBriefer(brief);
  const {me} = people;
  for (let i = 0; i < SLOTS_MAX; i += 1) service.create(me, {text: `브리핑 ${i}`, time: `${10 + i}:00`, repeat: 'daily'});
  assert.throws(() => service.create(me, {text: '하나 더', time: '20:00', repeat: 'daily'}), /시간대는 5개/);
  for (let i = 0; i < ONCE_MAX; i += 1) service.create(me, {text: `한 번 ${i}`, time: '23:00'});
  assert.throws(() => service.create(me, {text: '한 번 더', inMinutes: 30}), /한 번짜리 브리핑은 5개/);
  const {slots, once} = service.list(me);
  assert.deepEqual([slots.length, once.length, once[0].name, once[0].once], [5, 5, '한 번 0', true]);
  // 알림 예약은 따로 셈
  assert.equal(module.service.create(me, {text: '알림은 따로', time: '23:00'}).text, '알림은 따로');
});

test('when due, Haru is asked once for the whole slot and one notice goes out', async () => {
  const {service, module, people, sent, asked, state, brief, grant, setNow} = setup();
  module.setBriefer(brief);
  const {me} = people;
  const slot = service.create(me, {items: ['오늘 날씨 알려 줘', '오늘 일정 알려 줘'], time: '11:00', repeat: 'daily'});
  service.create(me, {text: '퇴근길 교통 알려 줘', time: '11:00'});

  setNow(at('2026-12-11T10:59'));
  assert.equal(await service.tick(), 0);
  setNow(at('2026-12-11T11:00') + 5000);
  assert.equal(await service.tick(), 2);
  await service.settled();
  assert.deepEqual(asked, [
    {user: me.id, text: '다음 2가지를 알려 주세요.\n1. 오늘 날씨 알려 줘\n2. 오늘 일정 알려 줘', title: '점심 브리핑', conversationId: null, shared: false},
    {user: me.id, text: '퇴근길 교통 알려 줘', title: '퇴근길 교통 알려 줘', conversationId: null, shared: true},
  ]);
  assert.deepEqual([sent[0].title, sent[0].body, sent[0].url], ['하루 브리핑 · 점심 브리핑', '오늘은 맑고 일정은 없어요.', '/hunbis/?c=conv-1']);
  assert.equal(sent.length, 2);
  const after = service.list(me);
  assert.deepEqual([after.slots.find(s => s.id === slot.id).when, after.once.length], ['내일 11:00', 0], '시간대는 다음 날로, 한 번짜리는 지워짐');
  assert.equal(await service.tick(), 0, '같은 브리핑이 다시 울리지 않음');

  // 하루가 다른 답을 하는 중이면 기다렸다 다시(대화를 이어 씀), 실패하면 못 만들었다고 알림
  state.busy = 2;
  state.answer = {ok: false, error: '하루가 지금 답하지 못했어요.', conversationId: 'conv-1'};
  setNow(at('2026-12-12T11:00') + 5000);
  await service.tick();
  await service.settled();
  assert.equal(asked.at(-1).conversationId, 'conv-1');
  assert.match(sent[2].body, /^브리핑을 만들지 못했어요\. 하루가 지금/);
  assert.notEqual(sent[0].tag, sent[2].tag);

  // 서버가 꺼져 있어 많이 늦었으면 건너뜀, 하루 권한이 꺼지면 조용히 넘김
  setNow(at('2026-12-13T11:30'));
  assert.equal(await service.tick(), 0);
  grant(me, ['schedule']);
  setNow(at('2026-12-14T11:00') + 5000);
  assert.equal(await service.tick(), 0);
  assert.equal(sent.length, 3);
});

test('briefing routes exist and removing an account removes its briefings', () => {
  const {service, module, people, brief, db} = setup();
  module.setBriefer(brief);
  service.create(people.me, {items: ['날씨', '일정'], time: '07:00', repeat: 'daily'});
  service.create(people.kid, {text: '날씨', time: '07:00', repeat: 'daily'});
  assert.deepEqual(module.routes.filter(r => r.path.startsWith('briefing/')).map(r => `${r.method} ${r.path}`),
    ['GET briefing/list', 'POST briefing/create', 'POST briefing/update', 'POST briefing/toggle', 'POST briefing/delete']);
  module.removeUser(people.me.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM briefings').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM briefing_items').get().n, 1);
});

test('a briefing asked for in the assistant room is tied to that room (results go there)', async () => {
  const {module, people, brief, asked, setNow} = setup();
  module.setBriefer(brief);
  const add = (args, talk) => module.tools.find(t => t.name === 'briefing_add').run({args, account: people.me, talk});
  await add({items: ['오늘 뉴스 정리해 줘'], time: '11:00', repeat: 'daily'}, {conversationId: 'room-1', room: 'room-1'});
  await add({items: ['환율 알려 줘'], time: '11:00'}, {conversationId: 'room-1', room: 'room-1'});
  await add({items: ['날씨 알려 줘'], time: '11:00', repeat: 'weekdays'}, {conversationId: 'other', room: null}); // 다른 대화에서 건 것
  setNow(at('2026-12-11T11:00'));
  await module.briefings.tick();
  await module.briefings.settled();
  assert.deepEqual(asked.map(a => [a.text, a.conversationId]).sort(), [['날씨 알려 줘', null], ['오늘 뉴스 정리해 줘', 'room-1'], ['환율 알려 줘', 'room-1']]);
});
