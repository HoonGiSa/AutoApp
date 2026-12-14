import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountStore} from '../../core/account-store.mjs';
import {openDb} from '../../core/db.mjs';
import {ApiError} from '../../core/errors.mjs';
import {parseLocal} from '../calendar/recur.mjs';
import {createScheduleModule} from './index.mjs';
import {NUDGE_DEFAULT} from './nudge.mjs';

// 먼저 챙기기: 기본 꺼짐, 켠 계정만 정한 시각에 한 번씩, 전부 멈춤·권한, 하루 도구와 화면 주소

const at = text => parseLocal(text);
const MIN = 60 * 1000;

function setup({now = at('2026-12-15T07:50')} = {}) {
  const db = openDb(':memory:');
  const accountStore = createAccountStore(db);
  const make = (name, features, role = 'member') => accountStore.createAccount({email: `${name}@test.kr`, name, role, features, provider: 'google', subject: name});
  make('관리자', [], 'admin');
  const people = {me: make('나', ['schedule', 'hunbis']), mom: make('엄마', ['schedule']), kid: make('아이', ['schedule', 'hunbis'])};
  const asked = [];
  const state = {busy: 0, answer: {ok: true, posted: false, conversationId: 'room'}};
  let clock = now;
  const module = createScheduleModule({db, accounts: {get: id => accountStore.getAccount(id)}, notify: async () => 1, now: () => clock, log: {error() {}}, wait: async () => {}});
  const nudger = async input => {
    if (state.busy > 0) { state.busy -= 1; throw new ApiError(409, '답하는 중'); }
    asked.push({user: input.account.id, quiet: input.quiet === true});
    return state.answer;
  };
  const tool = (account, args = {}) => module.tools.find(t => t.name === 'nudge').run({args, account});
  const step = async ms => { clock += ms; const n = await module.nudge.tick(); await module.nudge.settled(); return n; };
  return {module, nudge: module.nudge, people, asked, state, nudger, tool, step};
}

test('off by default; only Haru accounts can turn it on', () => {
  const {module, nudge, people, nudger} = setup();
  assert.equal(nudge.get(people.me).allowed, false); // 묻는 함수가 없으면 못 씀
  module.setNudger(nudger);
  assert.deepEqual(nudge.get(people.me), {allowed: true, on: false, times: NUDGE_DEFAULT, limit: 2});
  assert.equal(nudge.get(people.mom).allowed, false);
  assert.throws(() => nudge.set(people.mom, {on: true}), /하루/);
  assert.deepEqual(nudge.set(people.me, {on: true}).times, ['08:00']);
  assert.equal(nudge.get(people.me).on, true);
  assert.equal(nudge.get(people.kid).on, false); // 다른 계정은 그대로
});

test('times: HH:MM, up to two, sorted', () => {
  const {module, nudge, people, nudger} = setup();
  module.setNudger(nudger);
  assert.deepEqual(nudge.set(people.me, {on: true, times: ['18:30', '07:10']}).times, ['07:10', '18:30']);
  assert.throws(() => nudge.set(people.me, {times: ['8시']}), /HH:MM/);
  assert.throws(() => nudge.set(people.me, {times: ['07:00', '12:00', '18:00']}), /2번까지/);
  assert.throws(() => nudge.set(people.me, {times: []}), /하나는/);
  assert.deepEqual(nudge.get(people.me).times, ['07:10', '18:30']); // 틀린 값은 저장 안 됨
});

test('it looks once at each set time, only for accounts that turned it on', async () => {
  const {module, nudge, people, nudger, asked, step} = setup();
  module.setNudger(nudger);
  nudge.set(people.me, {on: true, times: ['08:00', '18:00']});
  assert.equal(await step(0), 0); // 07:50
  assert.equal(await step(10 * MIN), 1); // 08:00
  assert.equal(await step(MIN), 0); // 같은 때에 다시 안 함
  assert.equal(await step(10 * 60 * MIN), 1); // 18:01
  assert.equal(await step(14 * 60 * MIN), 1); // 다음 날 08:01
  assert.deepEqual(asked.map(a => a.user), [people.me.id, people.me.id, people.me.id]);
  nudge.set(people.me, {on: false});
  assert.equal(await step(10 * 60 * MIN), 0);
});

test('a time missed by more than ten minutes is skipped; pause-all skips too; busy Haru is retried', async () => {
  const {module, nudge, people, nudger, asked, state, step} = setup();
  module.setNudger(nudger);
  nudge.set(people.me, {on: true});
  assert.equal(await step(25 * MIN), 0); // 08:15 — 서버가 꺼져 있었음
  module.pause.set(people.me.id, true);
  assert.equal(await step(24 * 60 * MIN - 10 * MIN), 0); // 다음 날 08:05, 멈춤
  assert.equal(nudge.get(people.me).paused, true);
  module.pause.set(people.me.id, false);
  state.busy = 2;
  assert.equal(await step(24 * 60 * MIN), 1);
  assert.equal(asked.length, 1);
});

test('Haru tool and routes: read, turn on with times, try now', async () => {
  const {module, people, nudger, tool, asked, state} = setup();
  module.setNudger(nudger);
  assert.deepEqual(await tool(people.me), {on: false, times: ['08:00']});
  assert.deepEqual(await tool(people.me, {on: true, times: ['07:30']}), {on: true, times: ['07:30']});
  const route = (method, path) => module.routes.find(r => r.method === method && r.path === path).handle;
  assert.equal(route('GET', 'nudge')({account: people.me}).on, true);
  assert.equal(route('POST', 'nudge')({account: people.me, body: {on: false}}).on, false);
  assert.deepEqual(await route('POST', 'nudge/try')({account: people.me, body: {quiet: true}}), {posted: false, conversationId: 'room'});
  assert.deepEqual(asked.at(-1), {user: people.me.id, quiet: true});
  state.answer = {ok: false};
  await assert.rejects(route('POST', 'nudge/try')({account: people.me, body: {}}), /살펴보지 못했/);
  await assert.rejects(route('POST', 'nudge/try')({account: people.mom, body: {}}), /하루/);
});
