import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountStore} from '../../core/account-store.mjs';
import {openDb} from '../../core/db.mjs';
import {parseLocal} from '../calendar/recur.mjs';
import {createScheduleModule} from './index.mjs';
import {DAY_CHECKS, EVERY_DEFAULT, everyText, FAILS_MAX, WATCH_MAX} from './watch-service.mjs';
import {watchPrefetch} from './watch-tools.mjs';

// 모니터링: 정한 간격마다 확인을 시키고, 알릴 일일 때만 끄거나 이어 감. 수·간격·기간·하루 횟수 제한, 전부 멈춤, 하루 도구

const at = text => parseLocal(text);
const HOUR = 60 * 60 * 1000;

function setup({now = at('2026-12-15T10:00')} = {}) {
  const db = openDb(':memory:');
  const accountStore = createAccountStore(db);
  const make = (name, features, role = 'member') => accountStore.createAccount({email: `${name}@test.kr`, name, role, features, provider: 'google', subject: name});
  make('관리자', [], 'admin');
  const people = {me: make('나', ['schedule', 'hunbis']), mom: make('엄마', ['schedule'])};
  const sent = [];
  const asked = [];
  const state = {answer: {ok: true, alert: false, text: '지금 34,000원이에요.'}};
  let clock = now;
  const module = createScheduleModule({
    db, accounts: {get: id => accountStore.getAccount(id)},
    notify: async (userId, message) => { sent.push({userId, ...message}); return 1; },
    now: () => clock, log: {error() {}}, wait: async () => {},
  });
  const watcher = async input => { asked.push(input); return typeof state.answer === 'function' ? state.answer(input) : state.answer; };
  const tool = (name, account, args = {}, talk = null) => module.tools.find(t => t.name === name).run({args, account, talk});
  const step = async ms => { clock += ms; const n = await module.watches.tick(); await module.watches.settled(); return n; };
  return {module, service: module.watches, people, sent, asked, state, watcher, tool, step, setNow: t => { clock = t; }};
}

test('watch needs Haru: no watcher or no permission means no watch', () => {
  const {service, module, people, watcher} = setup();
  assert.throws(() => service.create(people.me, {task: '가격 확인'}), /하루/);
  assert.equal(service.list(people.me).allowed, false);
  module.setWatcher(watcher);
  assert.throws(() => service.create(people.mom, {task: '가격 확인'}), /하루/);
  assert.equal(service.list(people.mom).allowed, false);
  assert.equal(service.list(people.me).allowed, true);
});

test('watch rules: defaults, limits on interval, period, count and text', () => {
  const {service, module, people, watcher} = setup();
  module.setWatcher(watcher);
  const made = service.create(people.me, {task: '  선풍기가   3만 원 아래면 알림 '});
  assert.equal(made.task, '선풍기가 3만 원 아래면 알림');
  assert.equal(made.everyMinutes, EVERY_DEFAULT);
  assert.equal(made.every, '3시간마다');
  assert.equal(made.until, '12월 22일');
  assert.equal(made.keep, false);
  assert.equal(made.look, 'web');
  assert.equal(made.lookText, '웹');
  assert.throws(() => service.create(people.me, {task: '가', look: 'pc'}), /web/);
  assert.throws(() => service.create(people.me, {task: '가', time: '25:00'}), /HH:MM/);
  assert.throws(() => service.create(people.me, {task: ''}), /적어 주세요/);
  assert.throws(() => service.create(people.me, {task: 'x'.repeat(601)}), /600자/);
  assert.throws(() => service.create(people.me, {task: '가', everyMinutes: 30}), /60분/);
  assert.throws(() => service.create(people.me, {task: '가', everyMinutes: 2000}), /1440분/);
  assert.throws(() => service.create(people.me, {task: '가', days: 31}), /30일/);
  for (let i = 1; i < WATCH_MAX; i += 1) service.create(people.me, {task: `모니터링 ${i}`, everyMinutes: 1440, days: 30, repeat: true});
  assert.throws(() => service.create(people.me, {task: '하나 더'}), /5개까지/);
  assert.equal(everyText(1440), '하루에 한 번');
  assert.equal(everyText(90), '1시간 30분마다');
});

test('a watch checks right away, stays quiet when nothing to tell, and passes the last result to the next check', async () => {
  const {service, module, people, watcher, asked, sent, step} = setup();
  module.setWatcher(watcher);
  const made = service.create(people.me, {task: '가격 확인', everyMinutes: 60}, {conversationId: 'conv-1'});
  assert.equal(await step(0), 1);
  assert.equal(asked[0].task, '가격 확인');
  assert.equal(asked[0].last, '');
  assert.equal(asked[0].conversationId, 'conv-1');
  assert.equal(await step(30 * 60 * 1000), 0); // 아직 때가 아님
  assert.equal(await step(30 * 60 * 1000), 1);
  assert.equal(asked[1].last, '지금 34,000원이에요.');
  assert.equal(sent.length, 0);
  const [item] = service.list(people.me).items;
  assert.equal(item.id, made.id);
  assert.equal(item.enabled, true);
  assert.equal(item.last, '지금 34,000원이에요.');
});

test('an alert turns the watch off unless it was set to keep going', async () => {
  const {service, module, people, watcher, state, step} = setup();
  module.setWatcher(watcher);
  const once = service.create(people.me, {task: '한 번', everyMinutes: 60});
  const keep = service.create(people.me, {task: '계속', everyMinutes: 60, repeat: true});
  state.answer = {ok: true, alert: true, text: '29,000원으로 내려갔어요.', conversationId: 'conv-new'};
  assert.equal(await step(0), 2);
  const items = service.list(people.me).items;
  const a = items.find(item => item.id === once.id);
  const b = items.find(item => item.id === keep.id);
  assert.equal(a.enabled, false);
  assert.equal(a.state, 'alerted');
  assert.equal(b.enabled, true);
  assert.equal(await step(HOUR), 1); // 꺼진 것은 확인하지 않음
  // 다시 켜면 곧 확인
  assert.equal(service.setEnabled(people.me, {id: once.id, enabled: true}).enabled, true);
  assert.equal(await step(0), 1);
});

test('login needed pauses the watch; repeated failures pause it and tell the user once', async () => {
  const {service, module, people, watcher, state, sent, step} = setup();
  module.setWatcher(watcher);
  const made = service.create(people.me, {task: '로그인 필요한 곳', everyMinutes: 60});
  state.answer = {ok: true, alert: true, login: true, text: '네이버 로그인이 필요해요'};
  await step(0);
  let [item] = service.list(people.me).items;
  assert.equal(item.state, 'login');
  assert.equal(item.last, undefined); // 로그인 보고는 '지난번 확인'으로 남기지 않음
  service.setEnabled(people.me, {id: made.id, enabled: true});
  state.answer = {ok: false};
  for (let i = 0; i < FAILS_MAX; i += 1) await step(i ? HOUR : 0);
  [item] = service.list(people.me).items;
  assert.equal(item.enabled, false);
  assert.equal(item.state, 'failed');
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /모니터링을 멈췄어요/);
  assert.equal(sent[0].url, '/schedule/watch/');
});

test('pause-all skips checks; the period ends with one notice and the watch is removed', async () => {
  const {service, module, people, watcher, asked, sent, step} = setup();
  module.setWatcher(watcher);
  service.create(people.me, {task: '가격 확인', everyMinutes: 1440, days: 2});
  module.pause.set(people.me.id, true);
  assert.equal(await step(0), 0);
  assert.equal(service.list(people.me).paused, true);
  module.pause.set(people.me.id, false);
  assert.equal(await step(24 * HOUR), 1);
  assert.equal(asked.length, 1);
  await step(24 * HOUR);
  assert.equal(service.list(people.me).items.length, 0);
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /모니터링이 끝났어요/);
});

test('checks per account are capped per day', async () => {
  const {service, module, people, watcher, asked, step} = setup({now: at('2026-12-15T00:00')});
  module.setWatcher(watcher);
  for (let i = 0; i < WATCH_MAX; i += 1) service.create(people.me, {task: `모니터링 ${i}`, everyMinutes: 60, days: 30});
  for (let hour = 0; hour < 24; hour += 1) await step(hour ? HOUR : 0);
  assert.equal(asked.length, DAY_CHECKS); // 5개 × 24번 = 120번이 될 것을 48번에서 멈춤
  await step(HOUR); // 다음 날
  assert.equal(asked.length, DAY_CHECKS + WATCH_MAX);
});

test('Haru tools: add (bound to the talk), list, update, turn on and off, delete', async () => {
  const {module, people, watcher, tool, asked, step} = setup();
  module.setWatcher(watcher);
  const added = await tool('watch_add', people.me, {task: '공연 표가 나오면 알림', name: '공연 표', everyMinutes: 120, days: 3}, {conversationId: 'conv-9'});
  assert.equal(added.ok, true);
  assert.equal(added.every, '2시간마다');
  assert.equal(added.until, '12월 18일');
  await step(0);
  assert.equal(asked[0].conversationId, 'conv-9');
  const listed = await tool('watch_list', people.me);
  assert.equal(listed.watches.length, 1);
  assert.equal(listed.watches[0].last, '지금 34,000원이에요.');
  assert.equal(listed.max, WATCH_MAX);
  const off = await tool('watch_update', people.me, {id: added.id, enabled: false});
  assert.equal(off.off, true);
  const changed = await tool('watch_update', people.me, {id: added.id, everyMinutes: 60, repeat: true});
  assert.equal(changed.every, '1시간마다');
  assert.equal(changed.repeat, true);
  assert.equal(changed.off, undefined); // 고치면 켜짐
  await assert.rejects(tool('watch_update', people.me, {id: 'nope', enabled: true}), /찾지 못했/);
  assert.deepEqual(await tool('watch_delete', people.me, {id: added.id}), {ok: true, name: '공연 표'});
  assert.deepEqual(watchPrefetch({text: '모니터링 걸어 둔 거 뭐 있어?'}), {});
  assert.deepEqual(watchPrefetch({text: '감시 걸어 둔 거 뭐 있어?'}), {});
  assert.equal(watchPrefetch({text: '오늘 날씨'}), null);
});

test('watch routes: list, toggle, delete', async () => {
  const {module, service, people, watcher} = setup();
  module.setWatcher(watcher);
  const route = (method, path) => module.routes.find(r => r.method === method && r.path === path).handle;
  const made = service.create(people.me, {task: '가격 확인'});
  assert.equal(route('GET', 'watch/list')({account: people.me}).items.length, 1);
  assert.equal(route('POST', 'watch/toggle')({account: people.me, body: {id: made.id, enabled: false}}).enabled, false);
  assert.deepEqual(route('POST', 'watch/delete')({account: people.me, body: {id: made.id}}), {ok: true, name: '가격 확인'});
  assert.throws(() => route('POST', 'watch/delete')({account: people.mom, body: {id: made.id}}), /찾지 못했/);
});

test('one list for both: my own data is watched the same way, at a set time, until turned off', async () => {
  const {service, module, people, watcher, asked, sent, tool, step} = setup({now: at('2026-12-15T22:00')});
  module.setWatcher(watcher);
  const added = await tool('watch_add', people.me, {task: '답장해야 할 메일이 오면 알림', look: 'mine', name: '메일 챙기기', everyMinutes: 1440, time: '08:00', days: 0, repeat: true}, {conversationId: 'conv-2'});
  assert.equal(added.look, 'mine');
  assert.equal(added.until, '끌 때까지');
  assert.equal(added.next, '내일 08:00');
  assert.equal(await step(0), 0); // 시각을 정하면 걸자마자 확인하지 않음
  assert.equal(await step(10 * HOUR), 1); // 다음 날 08:00
  assert.equal(asked[0].look, 'mine');
  assert.equal(asked[0].conversationId, 'conv-2');
  // 늦게 돌아도 때가 밀리지 않음: 다음 확인은 그다음 날 08:00
  assert.equal(await step(23 * HOUR), 0);
  assert.equal(await step(HOUR), 1);
  // 끝나는 날이 없음
  await step(40 * 24 * HOUR);
  const [item] = service.list(people.me).items;
  assert.equal(item.untilAt, 0);
  assert.equal(item.lookText, '내 자료');
  assert.equal(sent.length, 0);
});

test('when Haru itself cannot answer (usage limit, no connection) the failure is not counted', async () => {
  const {service, module, people, watcher, state, sent, step} = setup();
  module.setWatcher(watcher);
  service.create(people.me, {task: '메일 오면 알림', look: 'mine', everyMinutes: 60});
  state.answer = {ok: false, model: true};
  for (let i = 0; i < FAILS_MAX + 2; i += 1) await step(i ? HOUR : 0);
  let [item] = service.list(people.me).items;
  assert.equal(item.enabled, true);
  assert.equal(sent.length, 0);
  // 하루가 답했지만 확인하지 못한 것은 그대로 셈
  state.answer = {ok: false};
  for (let i = 0; i < FAILS_MAX; i += 1) await step(HOUR);
  [item] = service.list(people.me).items;
  assert.equal(item.state, 'failed');
});

test('a watch that reached its goal (alerted and off) stays off when changed, until turned on on purpose', async () => {
  const {service, module, people, watcher, state, tool, step} = setup();
  module.setWatcher(watcher);
  const made = service.create(people.me, {task: '인증 메일 오면 알림', look: 'mine', everyMinutes: 60});
  state.answer = {ok: true, alert: true, text: '인증 완료 메일이 왔어요.'};
  await step(0);
  // '2시간마다로 바꿔' → 간격만 바뀌고 꺼진 채로, 확인도 안 함
  let changed = await tool('watch_update', people.me, {id: made.id, everyMinutes: 120});
  assert.equal(changed.off, true);
  assert.equal(service.list(people.me).items[0].state, 'alerted');
  assert.equal(service.list(people.me).items[0].everyMinutes, 120);
  assert.equal(await step(3 * HOUR), 0);
  // 분명히 다시 켜면 지켜봄
  state.answer = {ok: true, alert: false, text: '새 메일 없음'};
  changed = await tool('watch_update', people.me, {id: made.id, enabled: true, everyMinutes: 60});
  assert.equal(changed.off, undefined);
  assert.equal(await step(0), 1);
  // 실패·로그인으로 멈춘 것은 예전처럼 고치면 다시 켜짐
  state.answer = {ok: false};
  for (let i = 0; i < FAILS_MAX; i += 1) await step(HOUR);
  assert.equal(service.list(people.me).items[0].state, 'failed');
  assert.equal(service.update(people.me, {id: made.id, everyMinutes: 90}).enabled, true);
});

test('turning it back on or changing it checks soon without moving the set time', async () => {
  const {service, module, people, watcher, asked, step} = setup({now: at('2026-12-15T22:00')});
  module.setWatcher(watcher);
  const made = service.create(people.me, {task: '일정 챙기기', look: 'mine', everyMinutes: 1440, time: '08:00', days: 0, repeat: true});
  service.setEnabled(people.me, {id: made.id, enabled: false});
  assert.equal(service.setEnabled(people.me, {id: made.id, enabled: true}).next, '오늘 22:00');
  assert.equal(await step(0), 1);
  assert.equal(service.list(people.me).items[0].next, '내일 08:00');
  assert.equal(service.update(people.me, {id: made.id, task: '일정과 날씨 챙기기'}).task, '일정과 날씨 챙기기');
  assert.equal(await step(0), 1);
  assert.equal(await step(10 * HOUR), 1);
  assert.equal(asked.length, 3);
  assert.equal(service.update(people.me, {id: made.id, time: '07:30', days: 3}).until, '12월 19일');
  assert.equal(await step(0), 0);
  assert.equal(service.list(people.me).items[0].next, '내일 07:30');
});
