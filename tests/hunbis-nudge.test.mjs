import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {collectTools, createMcpRoutes, LOOK_ONLY} from '../core/hunbis/mcp.mjs';
import {createMemory, ROOM_SOURCE} from '../core/hunbis/memory.mjs';
import {createMessengerRoutes, noticeLead} from '../core/hunbis/messenger.mjs';
import {createNudger, NO_NUDGE, NUDGE_HEAD, NUDGE_HINT, NUDGE_LOOK} from '../core/hunbis/nudge.mjs';
import {createModules} from '../modules/index.mjs';
import {createMail} from '../core/mail/service.mjs';
import {createWork} from '../core/hunbis/work.mjs';

// 먼저 챙기기: 하루가 스스로 살펴보는 차례 — 보는 도구만(코드가 막음), 알릴 것이 없으면 아무것도 안 올림

const ENV = {OPENCLAW_GATEWAY_TOKEN: 'gw-test'};
const sse = text => new Response(new ReadableStream({
  start(controller) {
    const line = event => controller.enqueue(new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
    if (text === null) line({type: 'response.failed', response: {error: {message: 'boom'}}});
    else line({type: 'response.output_text.delta', delta: text});
    controller.close();
  },
}), {status: 200, headers: {'Content-Type': 'text/event-stream'}});

function setup(answer) {
  const db = openDb(':memory:');
  const dir = mkdtempSync(join(tmpdir(), 'haru-nudge-'));
  const store = createAccountStore(db);
  const owner = store.createAccount({email: 'owner@example.com', name: '주인', role: 'admin', features: [], provider: 'google', subject: 'g0'});
  const calls = [];
  const notices = [];
  const t = {db, store, owner, calls, notices, done: () => rmSync(dir, {recursive: true, force: true})};
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    const call = {session: body.user, text: body.input[0].content[0].text};
    calls.push(call);
    return sse(await answer(call, t));
  };
  t.messenger = createMessengerRoutes({db, env: ENV, uploadsDir: dir, fetchImpl, memory: createMemory({db}), notify: async (userId, message) => { notices.push({userId, ...message}); }, log: () => {}});
  t.nudge = createNudger({messenger: t.messenger, prefetch: {gather: async (_account, text) => `[하루 앱 자료] ${text}`}});
  t.room = () => t.messenger.store.latestConversation(owner.id, ROOM_SOURCE);
  t.texts = () => t.messenger.store.listMessages(owner.id, t.room().id).messages.map(m => `${m.role}:${m.status}:${m.text}`);
  return t;
}

test('nothing worth telling: nothing is posted and nothing is sent', async () => {
  const t = setup(async () => NO_NUDGE);
  const result = await t.nudge({account: t.owner});
  assert.deepEqual({ok: result.ok, posted: result.posted}, {ok: true, posted: false});
  assert.deepEqual(t.texts(), []);
  assert.equal(t.notices.length, 0);
  assert.match(t.calls[0].text, /\[먼저 챙기기\]/);
  assert.match(t.calls[0].text, /\[기억해 둔 것\]/); // 하루 비서 대화라 기억도 함께
  assert.ok(t.calls[0].text.includes(`[하루 앱 자료] ${NUDGE_LOOK}`)); // 오늘·내일 일정과 날씨는 서버가 먼저 받아 줌
  assert.equal(t.messenger.store.pendingReply(t.owner.id), null); // 답하던 글이 남지 않음
  t.done();
});

test('something worth telling: posted in the assistant room as a Haru message, with a notice', async () => {
  const t = setup(async () => '내일 오전 9시에 치과 예약이 있어요. 알림을 걸어 둘까요?');
  const result = await t.nudge({account: t.owner});
  assert.equal(result.posted, true);
  assert.equal(result.conversationId, t.room().id);
  assert.deepEqual(t.texts(), [`assistant:done:${NUDGE_HEAD}\n\n내일 오전 9시에 치과 예약이 있어요. 알림을 걸어 둘까요?`]);
  assert.equal(t.notices.length, 1);
  assert.equal(t.notices[0].title, '하루가 먼저 챙겼어요 · 하루 비서');
  assert.equal(noticeLead('글', 'nudge'), '하루가 먼저 챙겼어요');
  t.done();
});

test('quiet try and a failed answer: no notice, nothing posted when Haru cannot answer', async () => {
  const t = setup(async () => '우산을 챙기세요.');
  await t.nudge({account: t.owner, quiet: true});
  assert.equal(t.notices.length, 0);
  const u = setup(async () => null);
  const failed = await u.nudge({account: u.owner});
  assert.deepEqual({ok: failed.ok, posted: failed.posted}, {ok: false, posted: false});
  assert.deepEqual(u.texts(), []);
  t.done(); u.done();
});

test('the hint states the limits as facts', () => {
  assert.match(NUDGE_HINT, /보는 도구만/);
  assert.match(NUDGE_HINT, /제안만/);
  assert.ok(NUDGE_HINT.includes(NO_NUDGE));
});

test('during that turn the server marks the talk read-only, and only then', async () => {
  let during = null;
  const t = setup(async (_call, t) => { during = t.messenger.lookOnly(t.owner.id); return NO_NUDGE; });
  assert.equal(t.messenger.lookOnly(t.owner.id), false);
  await t.nudge({account: t.owner});
  assert.equal(during, true);
  assert.equal(t.messenger.lookOnly(t.owner.id), false);
  t.done();
});

test('MCP refuses every tool not marked readOnly while the talk is read-only', async () => {
  const db = openDb(':memory:');
  const store = createAccountStore(db);
  const user = store.createAccount({email: 'kid@example.com', name: '아이', role: 'admin', features: [], provider: 'google', subject: 'g1'});
  const ran = [];
  const modules = [{id: 'demo', routes: [], tools: [
    {name: 'look', readOnly: true, description: '보기', input: {type: 'object', properties: {}}, run: async () => { ran.push('look'); return {ok: true}; }},
    {name: 'change', description: '바꾸기', input: {type: 'object', properties: {}}, run: async () => { ran.push('change'); return {ok: true}; }},
  ]}];
  let readOnly = true;
  const [route] = createMcpRoutes({db, store, modules, talk: () => ({readOnly, conversationId: 'c'})}).filter(r => r.method === 'POST');
  const {token} = store.createDeviceToken(user.id, {name: '하루', scopes: ['hunbis']});
  const call = async name => {
    const reply = await route.handle({req: {headers: {authorization: `Bearer ${token}`}}, body: {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: {}}}});
    return (reply.body ?? reply).result;
  };
  assert.equal((await call('demo_look')).isError, undefined);
  const refused = await call('demo_change');
  assert.equal(refused.isError, true);
  assert.equal(refused.content[0].text, LOOK_ONLY);
  assert.deepEqual(ran, ['look']);
  readOnly = false;
  assert.equal((await call('demo_change')).isError, undefined);
});

test('which real tools are look-only: none that makes, changes, deletes, sends or starts work', () => {
  const db = openDb(':memory:');
  const store = createAccountStore(db);
  const dir = mkdtempSync(join(tmpdir(), 'haru-nudge-'));
  const messenger = createMessengerRoutes({db, env: ENV, uploadsDir: dir, log: () => {}});
  const modules = createModules({env: {}, db, accounts: {get: id => store.getAccount(id), list: () => []}, notify: async () => 0});
  const all = collectTools([...modules, createWork({messenger, env: ENV, log: () => {}}).toolModule, createMemory({db}).toolModule, createMail({db, env: {HARU_MAIL_KEY_FILE: join(dir, 'key.json')}}).toolModule]);
  const open = all.filter(tool => tool.readOnly).map(tool => tool.fullName).sort();
  assert.deepEqual(open, ['calendar_calendars', 'calendar_events', 'calendar_lunar', 'hunbis_mail_boxes', 'hunbis_mail_search', 'hunbis_memory_list', 'hunbis_work_list',
    'schedule_briefing_list', 'schedule_list', 'schedule_watch_list', 'transit_saved_trips', 'weather_past', 'weather_weather']);
  assert.ok(all.length > open.length + 15);
  rmSync(dir, {recursive: true, force: true});
});
