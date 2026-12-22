import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAccountStore} from '../core/account-store.mjs';
import {HUNBIS} from '../core/auth/access.mjs';
import {openDb} from '../core/db.mjs';
import {collectTools} from '../core/hunbis/mcp.mjs';
import {createMemory, MEMORY_MAX, NOTE_MAX, ROOM_HINT, ROOM_SOURCE, ROOM_TITLE} from '../core/hunbis/memory.mjs';
import {createMessengerRoutes} from '../core/hunbis/messenger.mjs';
import {USER_DATA_KEYS} from '../core/user-data.mjs';

// 하루 비서 대화: 계정마다 하나, 목록 맨 위 고정, 지울 수 없음. 기억해 둔 것은 그 대화에 글을 보낼 때마다 하루에게 함께 감

const sse = text => new Response(new ReadableStream({
  start(controller) {
    controller.enqueue(new TextEncoder().encode(`event: x\ndata: ${JSON.stringify({type: 'response.output_text.delta', delta: text})}\n\n`));
    controller.close();
  },
}), {status: 200, headers: {'Content-Type': 'text/event-stream'}});

function setup() {
  const db = openDb(':memory:');
  const dir = mkdtempSync(join(tmpdir(), 'haru-memory-'));
  const accounts = createAccountStore(db);
  const owner = accounts.createAccount({email: 'owner@example.com', name: '주인', role: 'admin', features: [], provider: 'google', subject: 'g0'});
  const other = accounts.createAccount({email: 'mom@example.com', name: '엄마', role: 'admin', features: [], provider: 'google', subject: 'g1'});
  const calls = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push({session: body.user, text: body.input[0].content[0].text});
    return sse('네, 알겠습니다.');
  };
  const memory = createMemory({db});
  const messenger = createMessengerRoutes({db, env: {OPENCLAW_GATEWAY_TOKEN: 'gw-test'}, uploadsDir: dir, fetchImpl, memory, log: () => {}});
  const route = (method, path) => messenger.routes.find(r => r.method === method && r.path === path);
  const list = account => route('GET', '/api/hunbis/conversations').handle({account}).conversations;
  return {owner, other, calls, memory, messenger, route, list, done: () => rmSync(dir, {recursive: true, force: true})};
}

test('every account has one room, and only that is listed', async () => {
  const t = setup();
  t.messenger.store.createConversation({userId: t.owner.id, title: '예전 대화'});
  const first = t.list(t.owner);
  assert.deepEqual(first.map(c => [c.title, c.fixed, c.source]), [[ROOM_TITLE, true, ROOM_SOURCE]], '예전 대화는 목록에 없음');
  assert.equal(t.list(t.owner)[0].id, first[0].id, '다시 불러도 하나뿐');
  assert.notEqual(t.list(t.other)[0].id, first[0].id, '계정마다 따로');
  t.done();
});

test('what Haru saved goes along with every message in the room, and only there', async () => {
  const t = setup();
  const tool = name => t.memory.toolModule.tools.find(x => x.name === name);
  assert.deepEqual(collectTools([t.memory.toolModule]).map(x => `${x.module}:${x.fullName}`), [`${HUNBIS}:hunbis_memory_save`, `${HUNBIS}:hunbis_memory_list`, `${HUNBIS}:hunbis_memory_delete`]);
  tool('memory_save').run({args: {text: '보고서는  항상 워드 파일로'}, account: t.owner});
  tool('memory_save').run({args: {text: '보고서는 항상 워드 파일로'}, account: t.owner}); // 같은 것은 한 번만
  const saved = tool('memory_save').run({args: {text: '메일 초안은 짧게'}, account: t.owner});
  assert.deepEqual(saved.memory, [{number: 1, text: '보고서는 항상 워드 파일로'}, {number: 2, text: '메일 초안은 짧게'}]);
  assert.deepEqual(tool('memory_list').run({account: t.other}).memory, [], '남의 기억은 안 보임');

  const room = t.messenger.store.getConversation(t.owner.id, t.list(t.owner)[0].id);
  const inRoom = await t.messenger.startChat({account: t.owner, conversation: room, text: '이번 주 보고서 써 줘', files: [], source: 'app'});
  await inRoom.run();
  const sent = t.calls.at(-1);
  assert.equal(sent.session, room.session, '한 세션으로 계속 이어짐');
  assert.ok(sent.text.startsWith(ROOM_HINT));
  assert.ok(sent.text.includes('[기억해 둔 것]\n1. 보고서는 항상 워드 파일로\n2. 메일 초안은 짧게\n[기억 끝]\n\n이번 주 보고서 써 줘'));
  assert.equal(t.messenger.store.listMessages(t.owner.id, room.id).messages[0].text, '이번 주 보고서 써 줘', '대화 기록에는 안내가 안 남음');

  const elsewhere = await t.messenger.startChat({account: t.owner, conversation: t.messenger.store.createConversation({userId: t.owner.id, title: '지난 대화'}), text: '날씨 어때', files: [], source: 'app'});
  await elsewhere.run();
  assert.equal(t.calls.at(-1).text, '날씨 어때', '다른 대화에는 안 붙음');

  assert.deepEqual(tool('memory_delete').run({args: {number: 1}, account: t.owner}).memory, [{number: 1, text: '메일 초안은 짧게'}]);
  assert.throws(() => tool('memory_delete').run({args: {number: 5}, account: t.owner}), {status: 404});
  assert.throws(() => tool('memory_save').run({args: {text: 'ㄱ'.repeat(NOTE_MAX + 1)}, account: t.owner}), {status: 400});
  for (let i = t.memory.list(t.owner.id).length; i < MEMORY_MAX; i += 1) t.memory.add(t.owner.id, `지시 ${i}`);
  assert.throws(() => t.memory.add(t.owner.id, '하나 더'), {status: 400});
  assert.ok(t.memory.hint(t.other.id).includes('(아직 없음)'));
  assert.ok(!USER_DATA_KEYS.includes('haru-assistant-memory-v1'), '화면이 고쳐 쓸 수 있는 값이 아님 (하루 도구로만)');
  t.done();
});

test('a briefing made in the room posts only the result there: no user message, remembered rules included', async () => {
  const {createBriefer, BRIEFING_HINT} = await import('../core/hunbis/briefing.mjs');
  const t = setup();
  t.memory.add(t.owner.id, '뉴스는 세 줄로');
  const room = t.list(t.owner)[0];
  const brief = createBriefer({messenger: t.messenger});
  const result = await brief({account: t.owner, text: '오늘 뉴스를 알려 줘', title: '아침 브리핑', conversationId: room.id});
  assert.deepEqual(result, {ok: true, text: '네, 알겠습니다.', conversationId: room.id});
  const messages = t.messenger.store.listMessages(t.owner.id, room.id).messages;
  assert.deepEqual(messages.map(m => [m.role, m.text]), [['assistant', '**아침 브리핑**\n\n네, 알겠습니다.']], '묻는 글은 대화에 안 남음');
  const sent = t.calls.at(-1).text;
  assert.ok(sent.includes('1. 뉴스는 세 줄로') && sent.endsWith(`${BRIEFING_HINT}\n\n오늘 뉴스를 알려 줘`));
  // 한 번짜리도 그 대화에 묶였으면 그 대화로
  await brief({account: t.owner, text: '내일 날씨', title: '내일 날씨', conversationId: room.id, shared: true});
  assert.equal(t.messenger.store.listMessages(t.owner.id, room.id).messages.length, 2);
  assert.equal(t.list(t.owner).length, 1, '브리핑 대화를 따로 만들지 않음');
  t.done();
});

test('the memory sheet can list and delete what Haru remembers (own notes only, stale deletes refused)', () => {
  const t = setup();
  const route = (method, path) => t.memory.routes.find(r => r.method === method && r.path === path);
  t.memory.add(t.owner.id, '첫째');
  t.memory.add(t.owner.id, '둘째');
  assert.deepEqual(route('GET', '/api/hunbis/memory').handle({account: t.owner}), {memory: [{number: 1, text: '첫째'}, {number: 2, text: '둘째'}], max: MEMORY_MAX});
  assert.deepEqual(route('GET', '/api/hunbis/memory').handle({account: t.other}).memory, []);
  assert.throws(() => route('POST', '/api/hunbis/memory/delete').handle({account: t.owner, body: {number: 1, text: '둘째'}}), {status: 409}, '번호와 글이 안 맞으면 안 지움');
  assert.deepEqual(route('POST', '/api/hunbis/memory/delete').handle({account: t.owner, body: {number: 1, text: '첫째'}}).memory, [{number: 1, text: '둘째'}]);
  assert.ok(t.memory.routes.every(r => r.access === 'feature:hunbis' && r.core));
  t.done();
});

test('background runs ask in a throwaway session, and their posts reach Haru with the user\'s next words', async () => {
  const {createBriefer} = await import('../core/hunbis/briefing.mjs');
  const {APART_LEAD, APART_SESSION_PREFIX} = await import('../core/hunbis/messenger.mjs');
  const db = openDb(':memory:');
  const dir = mkdtempSync(join(tmpdir(), 'haru-apart-'));
  const owner = createAccountStore(db).createAccount({email: 'owner@example.com', name: '주인', role: 'admin', features: [], provider: 'google', subject: 'g0'});
  const calls = [];
  const forgotten = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push({session: body.user, text: body.input[0].content[0].text});
    return sse(calls.length === 1 ? '김 부장님 메일이 와 있어요.' : '네, 알겠습니다.');
  };
  const messenger = createMessengerRoutes({db, env: {OPENCLAW_GATEWAY_TOKEN: 'gw-test'}, uploadsDir: dir, fetchImpl, memory: createMemory({db}), forgetSession: (agent, session) => forgotten.push(session), log: () => {}});
  const room = messenger.routes.find(r => r.path === '/api/hunbis/conversations').handle({account: owner}).conversations[0];
  const session = messenger.store.getConversation(owner.id, room.id).session;

  // 브리핑: 대화의 세션이 아니라 버리는 세션에서 묻고, 끝나면 그 세션을 지움
  await createBriefer({messenger})({account: owner, text: '메일 알려 줘', title: '아침 브리핑', conversationId: room.id});
  assert.ok(calls[0].session.startsWith(APART_SESSION_PREFIX) && calls[0].session !== session);
  assert.deepEqual(forgotten, [calls[0].session]);
  assert.ok(!calls[0].text.includes(APART_LEAD));

  // 사용자의 다음 말: 대화의 세션으로 가고, 뒤에서 올린 글이 함께 감 (화면에 남는 사용자 글은 그대로)
  const chat = await messenger.startChat({account: owner, conversation: messenger.store.getConversation(owner.id, room.id), text: '그 메일 뭐야?', files: [], source: 'app'});
  await chat.run();
  assert.equal(calls[1].session, session);
  assert.ok(calls[1].text.includes(APART_LEAD) && calls[1].text.includes('**아침 브리핑**\n\n김 부장님 메일이 와 있어요.') && calls[1].text.endsWith('그 메일 뭐야?'));
  assert.equal(chat.user.text, '그 메일 뭐야?');

  // 한 번 넘긴 글은 다시 넘기지 않음
  const again = await messenger.startChat({account: owner, conversation: messenger.store.getConversation(owner.id, room.id), text: '고마워', files: [], source: 'app'});
  await again.run();
  assert.ok(!calls[2].text.includes(APART_LEAD));

  // 하루가 답하지 못해 서버가 그대로 올린 글도 대화의 기억에 없으니 다음에 넘김. 대화의 세션으로 묻는 결과 글(작업 결과)에도 함께 감
  await messenger.report({account: owner, conversationId: room.id, prompt: '', fallback: '모니터링 결과: 가격이 내렸어요.'});
  await messenger.report({account: owner, conversationId: room.id, prompt: '[작업 결과] 끝', fallback: '끝'});
  assert.equal(calls[3].session, session);
  assert.ok(calls[3].text.includes('가격이 내렸어요.') && calls[3].text.endsWith('[작업 결과] 끝'));
  rmSync(dir, {recursive: true, force: true});
});
