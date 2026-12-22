import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {createBriefer} from '../core/hunbis/briefing.mjs';
import {createMcpRoutes} from '../core/hunbis/mcp.mjs';
import {createMemory} from '../core/hunbis/memory.mjs';
import {createMessengerRoutes} from '../core/hunbis/messenger.mjs';
import {agentIdFor, backIdFor, BACK_SCOPE, backServerFor, serverFor} from '../core/hunbis/names.mjs';
import {createTalk} from '../core/hunbis/talk.mjs';
import {createWork, APPROVE_MARK} from '../core/hunbis/work.mjs';
import {haruTools, HOST_TOOLS, workerTools} from '../scripts/hunbis-sync.mjs';

// 뒤 실행(브리핑·모니터링)은 전용 비서에서 돌아 사용자와의 대화와 동시에 되고, 도구 호출은 토큰으로 어느 쪽인지 가려짐

const ENV = {OPENCLAW_GATEWAY_TOKEN: 'gw-test'};
const sse = text => new Response(`event: x\ndata: ${JSON.stringify({type: 'response.output_text.delta', delta: text})}\n\n`, {status: 200, headers: {'Content-Type': 'text/event-stream'}});

// 비서마다 답을 붙잡아 두었다가 시험이 놓아 줌
function setup() {
  const db = openDb(':memory:');
  const dir = mkdtempSync(join(tmpdir(), 'haru-back-'));
  const accounts = createAccountStore(db);
  const owner = accounts.createAccount({email: 'owner@example.com', name: '주인', role: 'admin', features: [], provider: 'google', subject: 'g0'});
  const held = [];
  const fetchImpl = (_url, options) => new Promise(resolve => {
    const body = JSON.parse(options.body);
    held.push({agent: body.model.replace('openclaw/', ''), session: body.user, text: body.input[0].content[0].text, answer: text => resolve(sse(text))});
  });
  const messenger = createMessengerRoutes({db, env: ENV, uploadsDir: dir, fetchImpl, memory: createMemory({db}), log: () => {}});
  const work = createWork({messenger, env: ENV, fetchImpl, log: () => {}, wait: () => new Promise(resolve => setImmediate(resolve)), outDir: (_u, id) => join(dir, 'out', id)});
  const seen = [];
  const probe = {id: 'demo', tools: [
    {name: 'look', readOnly: true, description: '', input: {type: 'object', properties: {}}, run: async ({talk}) => { seen.push(talk); return {ok: true}; }},
    {name: 'change', description: '', input: {type: 'object', properties: {}}, run: async ({talk}) => { seen.push(talk); return {ok: true}; }},
  ]};
  const [route] = createMcpRoutes({db, store: accounts, modules: [probe, work.toolModule], talk: createTalk({messenger, pressedAt: work.pressedAt})}).filter(r => r.method === 'POST');
  const tokens = {front: accounts.createDeviceToken(owner.id, {name: '하루', scopes: ['hunbis']}).token, back: accounts.createDeviceToken(owner.id, {name: '뒤', scopes: [BACK_SCOPE]}).token};
  const call = async (side, name, args = {}) => (await route.handle({req: {headers: {authorization: `Bearer ${tokens[side]}`}}, body: {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: args}}})).result;
  const room = messenger.routes.find(r => r.path === '/api/hunbis/conversations').handle({account: owner}).conversations[0];
  const until = async test => { for (const end = Date.now() + 5000; Date.now() < end && !test();) await new Promise(resolve => setTimeout(resolve, 2)); assert.ok(test(), '기다리던 일이 안 일어남'); };
  const texts = id => messenger.store.listMessages(owner.id, id).messages.map(m => `${m.role}:${m.status}:${m.text}`);
  return {owner, held, messenger, work, seen, call, room, until, texts, done: () => rmSync(dir, {recursive: true, force: true})};
}

test('a briefing and the user\'s talk run at the same time, each tool call belonging to its own side', async () => {
  const t = setup();
  const other = t.messenger.store.createConversation({userId: t.owner.id, title: '다른 대화'});
  const briefing = createBriefer({messenger: t.messenger})({account: t.owner, text: '날씨', title: '아침 브리핑', conversationId: t.room.id});
  await t.until(() => t.held.length === 1);
  assert.equal(t.held[0].agent, backIdFor(t.owner.id));

  // 브리핑이 도는 중에 사용자가 말함 (예전에는 409)
  t.messenger.checkSend(t.owner, {text: '안녕'});
  const chat = await t.messenger.startChat({account: t.owner, conversation: other, text: '안녕', files: [], source: 'app'});
  const talking = chat.run();
  await t.until(() => t.held.length === 2);
  assert.equal(t.held[1].agent, agentIdFor(t.owner.id));

  await t.call('front', 'demo_look');
  await t.call('back', 'demo_change');
  assert.deepEqual(t.seen.map(s => [s.back, s.conversationId, s.room, Boolean(s.askedAt)]), [[false, other.id, null, true], [true, t.room.id, t.room.id, false]]);

  // 사용자의 답이 끝나기 전에 브리핑이 먼저 올라와도 서로 상관없음
  t.held[0].answer('맑아요.');
  assert.equal((await briefing).text, '맑아요.');
  t.held[1].answer('안녕하세요.');
  assert.equal((await talking).ok, true);
  assert.deepEqual(t.texts(t.room.id), ['assistant:done:**아침 브리핑**\n\n맑아요.']);
  assert.deepEqual(t.texts(other.id), ['user:done:안녕', 'assistant:done:안녕하세요.']);
  t.done();
});

test('background runs of one account take turns; with none running its token can only look', async () => {
  const t = setup();
  const report = (prompt, more = {}) => t.messenger.report({account: t.owner, conversationId: t.room.id, prompt, fallback: '', apart: true, ...more});
  const first = report('하나', {readOnly: true});
  const second = report('둘');
  await t.until(() => t.held.length === 1);
  assert.equal((await t.call('back', 'demo_change')).isError, true, '보는 도구만 쓰는 차례');
  t.held[0].answer('1');
  await first;
  await t.until(() => t.held.length === 2);
  assert.equal((await t.call('back', 'demo_change')).isError, undefined);
  t.held[1].answer('2');
  await second;
  assert.equal((await t.call('back', 'demo_change')).isError, true);
  assert.equal((await t.call('back', 'demo_look')).isError, undefined);
  // 묻는 동안 대화가 지워지면 올리지 않음
  const gone = t.messenger.store.createConversation({userId: t.owner.id, title: '지울 대화'});
  const third = report('셋', {conversationId: gone.id});
  await t.until(() => t.held.length === 3);
  t.messenger.store.deleteConversation(t.owner.id, gone.id);
  t.held[2].answer('3');
  assert.equal(await third, null);
  t.done();
});

test('a background run never uses the user\'s approval or stops the user\'s work', async () => {
  const t = setup();
  const ask = t.messenger.store.addMessage({userId: t.owner.id, conversationId: t.room.id, role: 'assistant', text: `3만 원이에요. 이대로 진행할까요?\n${APPROVE_MARK}`});
  t.work.approve(t.owner, {conversationId: t.room.id, messageId: ask.id});
  const run = t.messenger.report({account: t.owner, conversationId: t.room.id, prompt: '브리핑', fallback: '', apart: true});
  await t.until(() => t.held.length === 1);
  assert.equal((await t.call('back', 'hunbis_work_start', {task: '뒤에서 시작한 일', replace: true})).isError, undefined);
  await t.until(() => t.held.length === 2);
  assert.ok(!t.held[1].text.startsWith('[승인]'), '승인은 쓰이지 않음');
  assert.deepEqual(JSON.parse((await t.call('back', 'hunbis_work_stop')).content[0].text), {stopped: []});
  t.held[0].answer('끝');
  await run;
  assert.ok(t.work.pressedAt(t.owner.id, t.room.id) > 0, '승인은 사용자의 대화에 그대로 남아 있음');
  t.work.stop(t.owner, {conversationId: t.room.id});
  t.done();
});

test('a post landing while Haru answers does not hide that the user just approved', async () => {
  const t = setup();
  const store = t.messenger.store;
  store.addMessage({userId: t.owner.id, conversationId: t.room.id, role: 'assistant', text: `보낼까요?\n${APPROVE_MARK}`, now: Date.now() - 1000});
  const chat = await t.messenger.startChat({account: t.owner, conversation: store.getConversation(t.owner.id, t.room.id), text: '응', files: [], source: 'app'});
  const talking = chat.run();
  store.addMessage({userId: t.owner.id, conversationId: t.room.id, role: 'assistant', text: '**모니터링 · 가격**\n\n내렸어요.', now: Date.now() + 5});
  await t.call('front', 'demo_change');
  assert.ok(t.seen[0].askedAt);
  assert.equal(t.seen[0].pressedAt(), chat.user.createdAt);
  t.held[0].answer('보냈어요.');
  await talking;
  t.done();
});

test('OpenClaw side: each Haru agent sees only its own Haru tools, the worker none, all without host tools', () => {
  const servers = ['a', 'b'].flatMap(id => [serverFor(id), backServerFor(id)]);
  assert.equal(new Set(servers).size, 4);
  for (const own of servers) {
    const {deny} = haruTools(servers, own);
    assert.deepEqual(servers.filter(server => !deny.includes(`${server}__*`)), [own]);
    assert.ok(HOST_TOOLS.every(tool => deny.includes(tool)));
  }
  assert.ok(servers.every(server => workerTools(servers, {sandbox: true}).deny.includes(`${server}__*`)));
});
