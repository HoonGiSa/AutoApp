import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Writable} from 'node:stream';
import {createApp} from '../core/app.mjs';
import {createAccountStore} from '../core/account-store.mjs';
import {createAuth} from '../core/auth/routes.mjs';
import {openDb} from '../core/db.mjs';
import {createBriefer} from '../core/hunbis/briefing.mjs';
import {createMessengerRoutes, FILE_TYPES, noticeLead} from '../core/hunbis/messenger.mjs';
import {readSse} from '../core/hunbis/gateway.mjs';
import {agentIdFor} from '../core/hunbis/names.mjs';
import {BYE_ANSWER, createSiriRoutes, isEndWord, LATER_ANSWER, REPEAT_ANSWER, VOICE_HINT} from '../core/hunbis/siri.mjs';

// 하루 메신저(하루 탭): 권한, 첨부 올리기·보기, 보내기와 답 흘려보내기·저장, 오픈클로 실패 처리

const HOST = 'haru.example';
const ENV = {GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret', HARU_ADMIN_EMAIL: 'owner@example.com', ALLOWED_HOSTS: HOST, OPENCLAW_GATEWAY_TOKEN: 'gw-test'};

const sse = events => new Response(new ReadableStream({
  start(controller) {
    for (const e of events) controller.enqueue(new TextEncoder().encode(e === '[DONE]' ? 'data: [DONE]\n\n' : `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
    controller.close();
  },
}), {status: 200, headers: {'Content-Type': 'text/event-stream'}});

function setup(gateway, {siriWaitMs = 1000, prefetch = null} = {}) {
  const forgotten = [];
  const notices = [];
  const db = openDb(':memory:');
  const dir = mkdtempSync(join(tmpdir(), 'haru-uploads-'));
  const calls = [];
  const fetchImpl = async (url, options) => { calls.push({url, options, body: JSON.parse(options.body)}); return gateway(); };
  const auth = createAuth({db, env: ENV, moduleIds: ['transit']});
  const messenger = createMessengerRoutes({db, env: ENV, uploadsDir: dir, fetchImpl, forgetSession: (agentId, session) => forgotten.push({agentId, session}), notify: async (userId, message) => { notices.push({userId, ...message}); }, prefetch});
  const siri = createSiriRoutes({db, messenger, waitMs: siriWaitMs});
  const app = createApp({modules: [], env: ENV, auth, routes: [...messenger.routes, ...siri]});
  const store = createAccountStore(db);
  const owner = store.createAccount({email: 'owner@example.com', name: '주인', role: 'admin', features: [], provider: 'google', subject: 'g0'});
  const kid = store.createAccount({email: 'kid@example.com', name: '아이', role: 'member', features: ['transit'], provider: 'google', subject: 'g1'});
  for (const a of [owner, kid]) db.prepare('UPDATE users SET welcomed_at = 1 WHERE id = ?').run(a.id);
  const cookie = account => `haru_session=${store.createSession(account.id)}`;
  return {db, app, store, owner, kid, cookie, calls, messenger, dir, forgotten, notices, done: () => rmSync(dir, {recursive: true, force: true})};
}

// 앱에 요청을 보내고 응답(상태·헤더·본문)을 모읍니다.
async function request(app, {method = 'GET', path, cookie, body, type = 'application/json', bearer}) {
  const raw = body === undefined ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))];
  const req = {
    url: path, method,
    headers: {host: HOST, 'content-type': type, ...(cookie ? {cookie} : {}), ...(bearer ? {authorization: `Bearer ${bearer}`} : {})},
    async *[Symbol.asyncIterator]() { yield* raw; },
  };
  const chunks = [];
  const result = {};
  const res = new Writable({write(chunk, _enc, next) { chunks.push(Buffer.from(chunk)); next(); }});
  res.writeHead = (status, headers) => { result.status = status; result.headers = headers; res.headersSent = true; };
  const finished = new Promise(resolve => res.on('finish', resolve));
  await app.handler(req, res);
  if (!res.writableEnded) res.end();
  await finished;
  result.raw = Buffer.concat(chunks);
  const text = result.raw.toString();
  const kind = String(result.headers?.['Content-Type'] || '');
  if (kind.includes('ndjson')) result.lines = text.split('\n').filter(Boolean).map(line => JSON.parse(line));
  else if (kind.includes('json')) result.body = JSON.parse(text);
  return result;
}

test('only accounts with hunbis permission can use the messenger', async () => {
  const t = setup(() => sse([]));
  assert.equal((await request(t.app, {path: '/api/hunbis/conversations'})).status, 401);
  assert.equal((await request(t.app, {path: '/api/hunbis/conversations', cookie: t.cookie(t.kid)})).status, 403, '하루 꺼진 계정');
  t.store.updateAccount(t.kid.id, {features: ['transit', 'hunbis']}, {by: t.owner.id});
  const ok = await request(t.app, {path: '/api/hunbis/conversations', cookie: t.cookie(t.kid)});
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, {conversations: []});
  assert.equal((await request(t.app, {path: '/api/hunbis/conversations', cookie: t.cookie(t.owner)})).status, 200, '관리자는 항상');
  t.done();
});

test('a message streams the reply, saves both sides and attaches uploaded files', async () => {
  const t = setup(() => sse([
    {type: 'response.created'},
    {type: 'response.output_text.delta', delta: '안녕하세요, '},
    {type: 'response.output_text.delta', delta: '하루예요.'},
    {type: 'response.completed', response: {output: [{type: 'message', content: [{type: 'output_text', text: '안녕하세요, 하루예요.'}]}]}},
    '[DONE]',
  ]));
  const cookie = t.cookie(t.owner);

  const bad = await request(t.app, {method: 'POST', path: '/api/hunbis/upload?name=a.exe', cookie, body: Buffer.from('MZ'), type: 'application/x-msdownload'});
  assert.equal(bad.status, 415);
  const photo = await request(t.app, {method: 'POST', path: '/api/hunbis/upload?name=' + encodeURIComponent('사진.jpg'), cookie, body: Buffer.from([0xff, 0xd8, 0xff, 1, 2]), type: 'image/jpeg'});
  assert.equal(photo.status, 200);
  const doc = await request(t.app, {method: 'POST', path: '/api/hunbis/upload?name=../메모.txt', cookie, body: Buffer.from('장보기'), type: 'text/plain'});
  assert.equal(doc.body.file.name, '.._메모.txt', '경로 문자는 바꿈');

  const sent = await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '이 사진 봐줘', files: [photo.body.file.id, doc.body.file.id]}});
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.lines.map(l => l.type), ['start', 'delta', 'delta', 'done']);
  assert.equal(sent.lines[0].user.files.length, 2);
  assert.equal(sent.lines.at(-1).reply.text, '안녕하세요, 하루예요.');
  const conversation = sent.lines[0].conversation;
  assert.equal(conversation.title, '이 사진 봐줘', '새 대화 제목은 첫 글');
  assert.equal(conversation.session, undefined, '오픈클로 대화 이름은 화면에 안 보냄');

  // 오픈클로에 보낸 요청: 그 계정의 비서, 이 대화만의 이름, 사진·파일
  const call = t.calls[0];
  assert.equal(call.url, 'http://127.0.0.1:18789/v1/responses');
  assert.equal(call.options.headers.Authorization, 'Bearer gw-test');
  assert.equal(call.body.model, `openclaw/${agentIdFor(t.owner.id)}`);
  assert.equal(call.body.stream, true);
  assert.match(call.body.user, /^haru-c-[0-9a-f]{16}$/);
  const parts = call.body.input[0].content;
  assert.deepEqual(parts.map(p => p.type), ['input_text', 'input_image', 'input_file']);
  assert.ok(FILE_TYPES.includes('text/html'), 'HTML 파일도 받음');
  assert.equal(parts[1].source.media_type, 'image/jpeg');
  assert.equal(Buffer.from(parts[2].source.data, 'base64').toString(), '장보기');

  const history = await request(t.app, {path: '/api/hunbis/messages?conversation=' + conversation.id, cookie});
  assert.deepEqual(history.body.messages.map(m => [m.role, m.status]), [['user', 'done'], ['assistant', 'done']]);
  assert.equal(history.body.messages[0].files[0].name, '사진.jpg');

  // 하루 탭 음성 대화: 하루에게만 짧게 답하라는 안내를 붙이고, 기록엔 말한 내용만
  assert.ok(!t.calls.at(-1).body.input[0].content[0].text.startsWith(VOICE_HINT), '보통 글엔 안내 없음');
  const spoken = await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {conversation: conversation.id, text: '내일 날씨', voice: true}});
  assert.equal(spoken.status, 200);
  const spokenSent = t.calls.at(-1).body.input[0].content[0].text;
  assert.ok(spokenSent.startsWith(VOICE_HINT) && spokenSent.endsWith('내일 날씨'));
  const afterVoice = await request(t.app, {path: '/api/hunbis/messages?conversation=' + conversation.id, cookie});
  assert.equal(afterVoice.body.messages.at(-2).text, '내일 날씨');

  // 이미 보낸 파일은 다시 붙일 수 없고, 남의 파일도 볼 수 없음
  const again = await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {files: [photo.body.file.id]}});
  assert.equal(again.status, 400);
  const view = await request(t.app, {path: photo.body.file.url, cookie});
  assert.equal(view.status, 200);
  assert.equal(view.headers['Content-Type'], 'image/jpeg');
  assert.deepEqual([...view.raw], [0xff, 0xd8, 0xff, 1, 2]);
  t.store.updateAccount(t.kid.id, {features: ['hunbis']}, {by: t.owner.id});
  assert.equal((await request(t.app, {path: photo.body.file.url, cookie: t.cookie(t.kid)})).status, 404);
  const textView = await request(t.app, {path: doc.body.file.url, cookie});
  assert.match(textView.headers['Content-Disposition'], /^attachment;/, '사진 말고는 내려받기');
  t.done();
});

test('a failed or busy gateway leaves a clear error and allows a retry', async () => {
  let reply = () => new Response('{"error":{}}', {status: 500});
  const t = setup(() => reply());
  const cookie = t.cookie(t.owner);
  const failed = await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '안녕'}});
  assert.equal(failed.lines.at(-1).type, 'error');
  assert.match(failed.lines.at(-1).error, /답하지 못했어요/);
  assert.ok(!JSON.stringify(failed.lines).includes('gw-test'), '토큰이 새지 않음');
  const conversationId = failed.lines[0].conversation.id;
  const saved = (await request(t.app, {path: '/api/hunbis/messages?conversation=' + conversationId, cookie})).body.messages;
  assert.equal(saved.at(-1).status, 'error');

  // 답하는 중이면 (다른 대화라도) 새로 보낼 수 없음
  t.messenger.store.addMessage({userId: t.owner.id, conversationId, role: 'assistant', status: 'pending'});
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '또'}})).status, 409);
  // 서버가 중간에 꺼져 오래 남은 '답하는 중'은 실패로 바뀜
  assert.equal(t.messenger.store.failStale(Date.now() + 11 * 60 * 1000), 1);
  reply = () => sse([{type: 'response.output_text.delta', delta: '네'}, {type: 'response.failed'}, '[DONE]']);
  const cut = await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '또'}});
  assert.equal(cut.lines.at(-1).type, 'error');
  assert.equal(cut.lines.at(-1).reply.text, '네', '받은 만큼은 남김');
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: ''}})).status, 400);
  // ChatGPT 사용 한도: 연결 끊김이 아니라 한도라고 알려 줌
  reply = () => sse([{type: 'response.failed', response: {status: 'failed', error: {code: 'MODEL_FALLBACK_SKIPPED', message: 'All models failed (1): openai/gpt-6-astra: Provider openai is in cooldown (rate_limit)'}}}, '[DONE]']);
  const limited = await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '날씨'}});
  assert.match(limited.lines.at(-1).error, /사용 한도/);
  reply = () => new Response('{}', {status: 429});
  assert.match((await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '날씨'}})).lines.at(-1).error, /사용 한도/);
  t.done();
});

test('unsent uploads are cleaned up after a day', async () => {
  const t = setup(() => sse([]));
  const cookie = t.cookie(t.owner);
  const up = await request(t.app, {method: 'POST', path: '/api/hunbis/upload?name=a.png', cookie, body: Buffer.from('png'), type: 'image/png'});
  const file = join(t.dir, (await import('../core/hunbis/names.mjs')).slugFor(t.owner.id), up.body.file.id);
  assert.ok(existsSync(file));
  t.db.prepare('UPDATE chat_files SET created_at = 0').run();
  await t.messenger.cleanup();
  assert.ok(!existsSync(file));
  assert.equal(t.messenger.store.getFile(t.owner.id, up.body.file.id), null);
  t.done();
});

test('SSE reader joins multi-line data and handles split chunks', async () => {
  const parts = ['event: a\ndata: {"x"', ':1}\n\nda', 'ta: [DONE]\n\n'];
  const body = (async function* () { for (const p of parts) yield new TextEncoder().encode(p); })();
  const events = [];
  for await (const e of readSse(body)) events.push(e);
  assert.deepEqual(events, [{event: 'a', data: '{"x":1}'}, {event: 'message', data: '[DONE]'}]);
});

test('search finds my messages only and the drawer lists sent photos, files and links', async () => {
  const t = setup(() => sse([]));
  const cookie = t.cookie(t.owner);
  const s = t.messenger.store;
  const mine = s.createConversation({userId: t.owner.id});
  const other = s.createConversation({userId: t.owner.id});
  const kids = s.createConversation({userId: t.kid.id});
  s.addMessage({userId: t.owner.id, conversationId: mine.id, role: 'user', text: '광명 날씨 100% 맞아?', now: 1000});
  s.addMessage({userId: t.owner.id, conversationId: mine.id, role: 'assistant', text: '광명은 맑아요. [기상청](https://www.weather.go.kr/w/index.do) 참고, https://example.com/a.', now: 2000});
  s.addMessage({userId: t.owner.id, conversationId: other.id, role: 'user', text: '광명 맛집', now: 2500});
  s.addMessage({userId: t.kid.id, conversationId: kids.id, role: 'user', text: '광명 가는 길', now: 3000});
  const q = query => request(t.app, {path: `/api/hunbis/search?conversation=${mine.id}&q=${encodeURIComponent(query)}`, cookie});
  const found = await q('광명');
  assert.deepEqual(found.body.results.map(r => r.createdAt), [2000, 1000], '최근 것부터, 이 대화만');
  assert.equal((await q('0%')).body.results.length, 1, '%는 글자 그대로');
  assert.equal((await q('_')).body.results.length, 0);
  assert.deepEqual((await q('')).body.results, []);
  assert.equal((await request(t.app, {path: `/api/hunbis/search?conversation=${kids.id}&q=a`, cookie})).status, 404, '남의 대화');

  const photo = await request(t.app, {method: 'POST', path: '/api/hunbis/upload?name=a.png', cookie, body: Buffer.from('png'), type: 'image/png'});
  const doc = await request(t.app, {method: 'POST', path: '/api/hunbis/upload?name=b.pdf', cookie, body: Buffer.from('%PDF'), type: 'application/pdf'});
  await request(t.app, {method: 'POST', path: '/api/hunbis/upload?name=unsent.png', cookie, body: Buffer.from('png'), type: 'image/png'});
  const message = s.addMessage({userId: t.owner.id, conversationId: mine.id, role: 'user', text: '', now: 4000});
  s.attachFiles(message.id, [photo.body.file.id, doc.body.file.id]);
  const drawer = (await request(t.app, {path: '/api/hunbis/drawer?conversation=' + mine.id, cookie})).body;
  assert.deepEqual(drawer.photos.map(p => p.name), ['a.png'], '보내지 않은 첨부는 빠짐');
  assert.deepEqual(drawer.files.map(f => [f.name, f.createdAt]), [['b.pdf', 4000]]);
  assert.match(drawer.photos[0].url, /^\/api\/hunbis\/file\?id=/);
  assert.deepEqual(drawer.links.map(l => [l.title, l.host]), [['기상청', 'www.weather.go.kr'], ['', 'example.com']]);
  assert.deepEqual((await request(t.app, {path: '/api/hunbis/drawer?conversation=' + other.id, cookie})).body.photos, [], '다른 대화의 서랍은 따로');
  assert.equal((await request(t.app, {path: '/api/hunbis/drawer?conversation=' + mine.id, cookie: t.cookie(t.kid)})).status, 403);
  t.done();
});

test('conversations: continue, start new, rename and delete with files and the assistant memory', async () => {
  const t = setup(() => sse([{type: 'response.output_text.delta', delta: '네'}, '[DONE]']));
  const cookie = t.cookie(t.owner);
  const send = body => request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body});
  const first = (await send({text: '  여행 계획\n세워줘  '})).lines[0].conversation;
  assert.equal(first.title, '여행 계획');
  await send({conversation: first.id, text: '이어서'});
  const second = (await send({text: '날씨'})).lines[0].conversation;
  assert.notEqual(second.id, first.id);
  const users = t.calls.map(c => c.body.user);
  assert.equal(users[0], users[1], '같은 대화는 오픈클로에서도 이어짐');
  assert.notEqual(users[2], users[0], '새 대화는 기억이 따로');

  let list = (await request(t.app, {path: '/api/hunbis/conversations', cookie})).body.conversations;
  assert.deepEqual(list.map(c => c.id), [second.id, first.id], '최근 대화부터');
  assert.equal((await request(t.app, {path: '/api/hunbis/messages?conversation=' + first.id, cookie})).body.messages.length, 4);
  assert.equal((await send({conversation: 'nope', text: 'a'})).status, 404);

  const renamed = await request(t.app, {method: 'POST', path: '/api/hunbis/conversation/rename', cookie, body: {id: first.id, title: ' 제주   여행 '}});
  assert.equal(renamed.body.conversation.title, '제주 여행');
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/conversation/rename', cookie, body: {id: first.id, title: ' '}})).status, 400);
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/conversation/rename', cookie: t.cookie(t.kid), body: {id: first.id, title: 'x'}})).status, 403);

  // 첨부가 있는 대화 지우기: 파일·글·대화, 오픈클로 기억까지
  const up = await request(t.app, {method: 'POST', path: '/api/hunbis/upload?name=a.png', cookie, body: Buffer.from('png'), type: 'image/png'});
  await send({conversation: first.id, files: [up.body.file.id]});
  const file = join(t.dir, (await import('../core/hunbis/names.mjs')).slugFor(t.owner.id), up.body.file.id);
  assert.ok(existsSync(file));
  t.store.updateAccount(t.kid.id, {features: ['hunbis']}, {by: t.owner.id});
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/conversation/delete', cookie: t.cookie(t.kid), body: {id: first.id}})).status, 404, '남의 대화');
  const deleted = await request(t.app, {method: 'POST', path: '/api/hunbis/conversation/delete', cookie, body: {id: first.id}});
  assert.deepEqual(deleted.body, {ok: true});
  assert.ok(!existsSync(file), '첨부 파일도 지움');
  assert.deepEqual(t.forgotten, [{agentId: agentIdFor(t.owner.id), session: users[0]}]);
  list = (await request(t.app, {path: '/api/hunbis/conversations', cookie})).body.conversations;
  assert.deepEqual(list.map(c => c.id), [second.id]);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE conversation_id = ?').get(first.id).n, 0);

  // 답하는 중인 대화는 못 지움
  t.messenger.store.addMessage({userId: t.owner.id, conversationId: second.id, role: 'assistant', status: 'pending'});
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/conversation/delete', cookie, body: {id: second.id}})).status, 409);
  t.done();
});

test('old single-chat messages move into one conversation that keeps the old assistant memory', async () => {
  const {DatabaseSync} = await import('node:sqlite');
  const {readMigrations} = await import('../core/db.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'haru-migrate-'));
  const path = join(dir, 'haru.db');
  const raw = new DatabaseSync(path);
  for (const m of readMigrations().filter(m => m.version <= 3)) raw.exec(m.sql);
  raw.exec('PRAGMA user_version = 3');
  raw.exec("INSERT INTO users (id, email, name, role, status, created_at) VALUES ('u1', 'a@example.com', 'A', 'member', 'active', 1)");
  raw.exec("INSERT INTO chat_messages (id, user_id, role, text, created_at) VALUES ('m1', 'u1', 'user', '', 10), ('m2', 'u1', 'user', '  오늘 날씨\n알려줘', 20), ('m3', 'u1', 'assistant', '맑아요', 30)");
  raw.close();
  const db = openDb(path);
  const rows = db.prepare('SELECT * FROM chat_conversations').all();
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].title, rows[0].session, rows[0].created_at, rows[0].updated_at], ['오늘 날씨 알려줘', 'haru-messenger', 10, 30]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE conversation_id = ?').get(rows[0].id).n, 3);
  db.close();
  rmSync(dir, {recursive: true, force: true});
});

test('a finished reply notifies the phone only when the hunbis screen is not in front', async () => {
  const t = setup(() => sse([
    {type: 'response.output_text.delta', delta: '**내일**은 [맑아요](https://x.example).'},
    {type: 'response.completed', response: {output: [{type: 'message', content: [{type: 'output_text', text: '**내일**은 [맑아요](https://x.example).'}]}]}},
    '[DONE]',
  ]));
  const cookie = t.cookie(t.owner);
  const presence = visible => request(t.app, {method: 'POST', path: '/api/hunbis/presence', cookie, body: {visible}});

  await presence(true);
  const first = await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '내일 날씨'}});
  assert.equal(t.notices.length, 0, '화면을 보는 중이면 알림 없음');

  await presence(false);
  await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '모레는?', conversation: first.lines[0].conversation.id}});
  assert.equal(t.notices.length, 1);
  const notice = t.notices[0];
  assert.equal(notice.userId, t.owner.id);
  assert.equal(notice.title, '하루 · 내일 날씨');
  // 알림 제목 앞말: 결정이 필요한 것·막힌 것·못 끝낸 것·끝난 작업을 구분
  assert.equal(noticeLead('볼펜 1개 1,000원이에요.\n\n[승인 요청]', 'done'), '승인이 필요해요');
  assert.equal(noticeLead('네이버 로그인이 필요해요.\n[로그인 화면 열기]', 'done'), '로그인이 필요해요');
  assert.equal(noticeLead('사이트가 열리지 않았어요', 'failed'), '끝내지 못했어요');
  assert.equal(noticeLead('장바구니에 담았어요', 'done'), '작업이 끝났어요');
  assert.equal(noticeLead('내일은 맑아요'), '하루');
  assert.equal(notice.body, '내일은 맑아요.', '마크다운 기호는 걷어 냄');
  assert.equal(notice.url, '/hunbis/?c=' + first.lines[0].conversation.id);
  assert.equal(notice.tag, 'hunbis-' + first.lines[0].conversation.id);

  // 개발 시험으로 보낸 대화(quiet: true)는 알림 없음 — 그 대화에 이어 보내도 같음
  const quiet = await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '[시험] 알림 없이', quiet: true}});
  await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '이어서', conversation: quiet.lines[0].conversation.id}});
  assert.equal(t.notices.length, 1, '조용한 대화는 알림을 안 보냄');
  t.done();
});

const answerOnce = (text, gate = Promise.resolve()) => async () => { await gate; return sse([
  {type: 'response.completed', response: {output: [{type: 'message', content: [{type: 'output_text', text}]}]}}, '[DONE]',
]); };

test('siri asks with its own token and continues the recent siri conversation', async () => {
  const t = setup(answerOnce('## 내일\n**맑아요**'));
  const cookie = t.cookie(t.owner);
  const made = await request(t.app, {method: 'POST', path: '/api/hunbis/siri/token', cookie, body: {name: '내 아이폰'}});
  assert.match(made.body.token, /^haru_/);
  const listed = await request(t.app, {path: '/api/hunbis/siri/tokens', cookie});
  assert.deepEqual(listed.body.tokens.map(x => x.name), ['내 아이폰']);
  assert.equal(listed.body.tokens[0].token, undefined, '원문은 다시 안 보임');

  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/ask', body: {text: '날씨'}})).status, 401);
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/ask', cookie, body: {text: '날씨'}})).status, 401, '쿠키 로그인은 안 받음');
  const mcpToken = t.store.createDeviceToken(t.owner.id, {name: 'mcp', scopes: ['hunbis']}).token;
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: mcpToken, body: {text: '날씨'}})).status, 401, '하루 도구 토큰은 안 됨');

  const first = await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: made.body.token, body: {text: '내일 날씨 어때?'}});
  assert.equal(first.status, 200);
  assert.equal(first.body.answer, '내일 맑아요', '읽어 주기 좋게 마크다운 기호를 걷어 냄');
  assert.equal(first.body.next, 'listen', '대화 모드: 다시 듣기');
  const sentText = t.calls.at(-1).body.input[0].content[0].text;
  assert.ok(sentText.startsWith(VOICE_HINT), '하루에게 음성용 짧은 답 안내');
  assert.ok(sentText.endsWith('내일 날씨 어때?'));
  const saved = (await request(t.app, {path: '/api/hunbis/messages?conversation=' + first.body.conversation, cookie})).body.messages;
  assert.equal(saved[0].text, '내일 날씨 어때?', '대화 기록엔 사용자 말만');
  const calls = t.calls.length;
  const bye = await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: made.body.token, body: {text: '고마워!'}});
  assert.deepEqual(bye.body, {answer: BYE_ANSWER, next: 'stop'});
  assert.equal(t.calls.length, calls, '끝내는 말은 하루에게 안 물음');
  const again = await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: made.body.token, body: {text: '모레는?'}});
  assert.equal(again.body.conversation, first.body.conversation, '방금 대화에 이어서');
  const before = t.calls.length;
  const repeat = await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: made.body.token, body: {text: '모레는?'}});
  assert.deepEqual([repeat.body.answer, repeat.body.next], [REPEAT_ANSWER, 'stop'], '받아쓰기가 같은 말을 다시 주면 멈춤');
  assert.equal(t.calls.length, before, '같은 말은 하루에게 다시 안 물음');
  const list = (await request(t.app, {path: '/api/hunbis/conversations', cookie})).body.conversations;
  assert.deepEqual(list.map(c => [c.title, c.source]), [['내일 날씨 어때?', 'siri']]);
  assert.equal(t.notices.length, 0, '시리가 답을 읽었으면 알림 없음');
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: made.body.token, body: {text: ' '}})).body.answer, '보낼 내용을 적어 주세요.');
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/ask', body: {text: 'x'}})).body.next, 'stop', '오류면 멈춤');

  // 다른 사람 권한이 꺼지면 토큰도 못 씀
  t.store.updateAccount(t.kid.id, {features: ['hunbis']}, {by: t.owner.id});
  const kidToken = (await request(t.app, {method: 'POST', path: '/api/hunbis/siri/token', cookie: t.cookie(t.kid), body: {}})).body;
  assert.equal(kidToken.name, '시리 단축어');
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/siri/revoke', cookie, body: {id: kidToken.id}})).status, 404, '남의 토큰은 못 끊음');
  t.store.updateAccount(t.kid.id, {features: []}, {by: t.owner.id});
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: kidToken.token, body: {text: '안녕'}})).status, 403);

  assert.deepEqual((await request(t.app, {method: 'POST', path: '/api/hunbis/siri/revoke', cookie, body: {id: made.body.id}})).body, {ok: true});
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: made.body.token, body: {text: '날씨'}})).status, 401, '끊은 토큰');
  t.done();
});

test('a slow siri answer says it will notify, then notifies when done', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const t = setup(answerOnce('긴 답이에요', gate), {siriWaitMs: 20});
  const token = (await request(t.app, {method: 'POST', path: '/api/hunbis/siri/token', cookie: t.cookie(t.owner), body: {}})).body.token;
  const reply = await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: token, body: {text: '보고서 정리해 줘'}});
  assert.equal(reply.body.answer, LATER_ANSWER);
  assert.equal(reply.body.pending, true);
  assert.equal(reply.body.next, 'stop');
  assert.equal(t.notices.length, 0);
  release();
  for (let i = 0; i < 50 && !t.notices.length; i += 1) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(t.notices.length, 1);
  assert.equal(t.notices[0].body, '긴 답이에요');
  assert.equal(t.notices[0].url, '/hunbis/?c=' + reply.body.conversation);
  t.done();
});

test('plain text for notifications and siri drops markdown marks', async () => {
  const {plainText} = await import('../core/hunbis/messenger.mjs');
  assert.equal(plainText('광명은 **흐림** 8°C예요.\n\n- 비 소식 없음\n1. 미세먼지 보통\n\n[출처](https://x.example)\n```js\nx()\n```'), '광명은 흐림 8°C예요. 비 소식 없음 미세먼지 보통 (코드)', '링크만 있는 줄은 통째로');
  assert.equal(plainText(String.raw`본명은 김경동이에요. ([newsis.com](https://n.example/v?a=1))

[\"울릉도 원래 이런가\?\"…논란 \:\: 뉴시스 \:\:](https://n.example/v)`), '본명은 김경동이에요.', '출처 기사 제목 줄도 안 읽음');
  assert.equal(plainText('광명은 **구름 많음** 🌂☀️\n- 기온: **9~16℃**\n[기상청](https://k.example) 자료예요. 출처: [naver.com](https://n.example)'),
    '광명은 구름 많음 기온: 9에서 16℃ 기상청 자료예요.', '이모지·주소 글자 링크·남은 출처는 빼고, 글 속 링크 글자와 범위는 읽음');
  assert.equal(plainText('기온 -3°C'), '기온 -3°C', '글 중간의 빼기는 그대로');
  assert.equal(plainText('약 95만 명이에요. ([ranktube.co.kr](https://ranktube.co.kr/c?utm_source=openai)) 참고 https://a.example/b'), '약 95만 명이에요. 참고', '괄호 출처·주소는 소리로 안 읽음');
  const {VOICE_HINT} = await import('../public/hunbis/voice-rules.js');
  assert.match(VOICE_HINT, /음성 기능이 있다·없다는 말은 하지 마세요/, '하루가 "음성 기능이 연결되지 않아"라고 덧붙이지 않게');
});

test('a closing phrase ends the siri conversation, even with filler words', () => {
  for (const text of ['그만', '그만.', ' 고마워요! ', '이제 됐어', '끝', '그래 고마워', '그래, 알았어, 고마워. 수고했어', '중단 해 이제', '중단해 이제', '이제 그만해', '응 됐어 고마워', '오케이 종료', '멈춰', '그래 고생했어', '고생 많았어', '수고 많았어요', '오늘 고생했어', '이만할게', '잘 자']) assert.ok(isEndWord(text), text);
  for (const text of ['고마워 근데 내일 날씨는?', '그만 말하고 요약해 줘', '끝말잇기 하자', '', '네', '응 그래', '안녕', '중단된 작업 다시 해 줘', '알겠어 그럼 내일 일정은?', '고생했어 내일 일정 알려 줘', '잘했어 다음 거 해 줘']) assert.ok(!isEndWord(text), text);
});

test('haru ends the voice conversation itself when it hears a farewell the word list misses', async () => {
  const t = setup(answerOnce('천만에요, 좋은 하루 보내세요. [대화 끝]'));
  const token = t.store.createDeviceToken(t.owner.id, {name: '폰', scopes: ['siri']}).token;
  const text = '오케이 이 정도면 충분해 땡스';
  assert.ok(!isEndWord(text), '목록엔 없는 끝인사');
  const reply = await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: token, body: {text}});
  assert.equal(reply.body.next, 'stop', '하루가 [대화 끝]을 붙이면 멈춤');
  assert.equal(reply.body.answer, '천만에요, 좋은 하루 보내세요.', '표시는 읽지 않음');
  const saved = (await request(t.app, {path: '/api/hunbis/messages?conversation=' + reply.body.conversation, cookie: t.cookie(t.owner)})).body.messages;
  assert.equal(saved.at(-1).text, '천만에요, 좋은 하루 보내세요.', '기록에도 표시 없음');
  const {splitEndMark} = await import('../public/hunbis/voice-rules.js');
  assert.deepEqual(splitEndMark('내일은 [대화 끝]이라는 책이 나와요.'), {text: '내일은 [대화 끝]이라는 책이 나와요.', end: false}, '끝에 있을 때만');
  t.done();
});

test('the OpenClaw "No response" placeholder counts as a failure, not an answer', async () => {
  const t = setup(answerOnce('No response from OpenClaw.'));
  const token = (await request(t.app, {method: 'POST', path: '/api/hunbis/siri/token', cookie: t.cookie(t.owner), body: {}})).body.token;
  const reply = await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: token, body: {text: '안녕'}});
  assert.equal(reply.body.answer, '하루가 지금 답하지 못했어요. 잠시 후 다시 물어봐 주세요.');
  assert.equal(reply.body.next, 'stop');
  const saved = (await request(t.app, {path: '/api/hunbis/messages?conversation=' + reply.body.conversation, cookie: t.cookie(t.owner)})).body.messages;
  assert.deepEqual(saved.map(m => [m.role, m.status, m.text]), [['user', 'done', '안녕'], ['assistant', 'error', '']], '영어 문구는 저장하지 않음');
  t.done();
});

test('prefetched app data goes between the voice hint and the question, but is never saved', async () => {
  const gathered = [];
  const prefetch = {gather: async (account, text, {previous} = {}) => { gathered.push({user: account.id, text, previous}); return text.includes('날씨') ? '[하루 앱 자료] 날씨 맑음' : ''; }};
  const t = setup(() => sse([{type: 'response.output_text.delta', delta: '맑아요.'}, '[DONE]']), {prefetch});
  const cookie = t.cookie(t.owner);
  await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {text: '내일 날씨', voice: true}});
  assert.equal(t.calls.at(-1).body.input[0].content[0].text, `${VOICE_HINT}\n\n[하루 앱 자료] 날씨 맑음\n\n내일 날씨`, '안내 → 앱 자료 → 질문');
  const plain = await request(t.app, {method: 'POST', path: '/api/hunbis/send', cookie, body: {conversation: (await request(t.app, {path: '/api/hunbis/conversations', cookie})).body.conversations[0].id, text: '안녕'}});
  assert.equal(plain.status, 200);
  assert.equal(t.calls.at(-1).body.input[0].content[0].text, '안녕', '챙긴 게 없으면 그대로');
  assert.deepEqual(gathered.map(g => g.user), [t.owner.id, t.owner.id]);
  assert.deepEqual(gathered.map(g => g.previous), ['', '내일 날씨'], '같은 대화의 바로 앞 질문을 함께 넘김 (이어 묻기)');
  const conversation = (await request(t.app, {path: '/api/hunbis/conversations', cookie})).body.conversations[0];
  const saved = (await request(t.app, {path: '/api/hunbis/messages?conversation=' + conversation.id, cookie})).body.messages;
  assert.ok(saved.every(m => !m.text.includes('하루 앱 자료')), '기록엔 앱 자료가 안 남음');
  t.done();
});

test('wake warms the assistant in its own session, but skips one that was just used', async () => {
  const t = setup(answerOnce('네'));
  const cookie = t.cookie(t.owner);
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/wake', cookie: t.cookie(t.kid), body: {}})).status, 403, '하루 꺼진 계정');

  const woke = await request(t.app, {method: 'POST', path: '/api/hunbis/wake', cookie, body: {}});
  assert.deepEqual(woke.body, {woke: true});
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].body.user, 'haru-wake', '대화와 섞이지 않는 깨우기 전용 세션');
  assert.equal(t.calls[0].body.model, `openclaw/${agentIdFor(t.owner.id)}`);
  assert.ok(t.calls[0].options.signal, '모델에 가기 전에 끊을 수 있게');
  assert.deepEqual((await request(t.app, {method: 'POST', path: '/api/hunbis/wake', cookie, body: {}})).body, {woke: false}, '방금 깨움');
  assert.equal(t.calls.length, 1);

  // 시리 단축어: 시리 토큰으로 (쿠키는 안 받음). 방금 대화한 비서는 아직 깨어 있으니 건너뜀
  const token = (await request(t.app, {method: 'POST', path: '/api/hunbis/siri/token', cookie, body: {}})).body.token;
  assert.equal((await request(t.app, {method: 'POST', path: '/api/hunbis/siri/wake', cookie})).status, 401);
  await request(t.app, {method: 'POST', path: '/api/hunbis/ask', bearer: token, body: {text: '안녕'}});
  const calls = t.calls.length;
  const siri = await request(t.app, {method: 'POST', path: '/api/hunbis/siri/wake', bearer: token, type: ''});
  assert.deepEqual(siri.body, {ok: true, woke: false});
  assert.equal(t.calls.length, calls);
  t.done();
});

test('siri wake reaches a resting assistant and warms app data', async () => {
  const warmed = [];
  const t = setup(answerOnce('네'), {prefetch: {gather: async () => '', warm: async account => { warmed.push(account.id); return 1; }}});
  const token = (await request(t.app, {method: 'POST', path: '/api/hunbis/siri/token', cookie: t.cookie(t.owner), body: {}})).body.token;
  assert.deepEqual((await request(t.app, {method: 'POST', path: '/api/hunbis/siri/wake', bearer: token, type: ''})).body, {ok: true, woke: true});
  assert.equal(t.calls.at(-1).body.user, 'haru-wake');
  assert.deepEqual(warmed, [t.owner.id], '날씨 같은 기능 자료도 미리 받음');
  t.done();
});

test('a new conversation is retitled by the assistant after the first answer, in its own session', async () => {
  const {cleanTitle, titlePrompt} = await import('../core/hunbis/title.mjs');
  assert.equal(cleanTitle('"주말 부산 여행 계획".\n설명'), '주말 부산 여행 계획');
  assert.equal(cleanTitle('제목: **장보기 목록**'), '장보기 목록');
  assert.equal(cleanTitle(''), '');
  assert.equal(cleanTitle('가'.repeat(60)).length, 40);
  assert.match(titlePrompt('부산 가는 법', '기차가 좋아요'), /질문: 부산 가는 법\n답: 기차가 좋아요$/);

  // autoTitle을 켠 메신저: 첫 요청은 답, 두 번째(제목 세션)는 제목
  const db = openDb(':memory:');
  const dir = mkdtempSync(join(tmpdir(), 'haru-uploads-'));
  const calls = [];
  const forgotten = [];
  const answers = ['기차로 2시간 반이에요.', '"부산 가는 길"', '다음 답', '또 다른 답'];
  const fetchImpl = async (url, options) => {
    calls.push(JSON.parse(options.body));
    const text = answers[calls.length - 1];
    return sse([{type: 'response.output_text.delta', delta: text}, {type: 'response.completed', response: {output: []}}, '[DONE]']);
  };
  const messenger = createMessengerRoutes({db, env: ENV, uploadsDir: dir, fetchImpl, forgetSession: (agentId, session) => forgotten.push(session), autoTitle: true, log() {}});
  const me = createAccountStore(db).createAccount({email: 'owner@example.com', name: '주인', role: 'admin', features: [], provider: 'google', subject: 'g0'});
  const first = await messenger.startChat({account: me, text: '부산은 어떻게 가는 게 좋아?', source: 'app'});
  assert.equal(first.conversation.title, '부산은 어떻게 가는 게 좋아?', '처음엔 첫 글 앞부분');
  assert.equal((await first.run()).ok, true);
  await messenger.titlesDone();
  assert.equal(messenger.store.getConversation(me.id, first.conversation.id).title, '부산 가는 길');
  assert.equal(calls.length, 2);
  assert.match(calls[1].user, /^haru-title-[0-9a-f]{12}$/, '대화와 다른 세션으로 물음');
  assert.notEqual(calls[1].user, calls[0].user);
  assert.match(calls[1].input[0].content[0].text, /질문: 부산은 어떻게 가는 게 좋아\?\n답: 기차로 2시간 반이에요\.$/);
  assert.deepEqual(forgotten, [calls[1].user], '제목 세션은 바로 지움');
  assert.equal(messenger.store.pendingReply(me.id, Date.now()), null, '제목을 짓는 동안에도 다음 글을 보낼 수 있음');

  // 이어진 글에서는 다시 안 지음
  const again = await messenger.startChat({account: me, conversation: messenger.store.getConversation(me.id, first.conversation.id), text: '버스는?', source: 'app'});
  await again.run();
  await messenger.titlesDone();
  assert.equal(calls.length, 3);

  // 사람이 먼저 이름을 바꿨으면 하루가 덮지 않음
  const second = await messenger.startChat({account: me, text: '저녁 뭐 먹지', source: 'app'});
  messenger.store.renameConversation(me.id, second.conversation.id, '내가 지은 이름');
  answers[3] = '저녁 메뉴'; answers[4] = '하루가 지은 이름';
  await second.run();
  await messenger.titlesDone();
  assert.equal(messenger.store.getConversation(me.id, second.conversation.id).title, '내가 지은 이름');
  assert.equal(messenger.store.setAutoTitle(me.id, second.conversation.id, '또'), false);
  rmSync(dir, {recursive: true, force: true});
});

test('a briefing slot keeps its own conversation, one-off briefings share one', async () => {
  const t = setup(answerOnce('오늘은 **맑아요**.'));
  const brief = createBriefer({messenger: t.messenger});
  const first = await brief({account: t.owner, text: '오늘 날씨와 일정 알려 줘', title: '아침 브리핑', conversationId: null});
  assert.deepEqual([first.ok, first.text], [true, '오늘은 맑아요.'], '알림용으로 마크다운을 걷어 냄');
  assert.match(t.calls[0].body.input[0].content[0].text, /^\[예약 브리핑\]/);
  const titleOf = id => t.messenger.store.getConversation(t.owner.id, id).title;
  assert.equal(titleOf(first.conversationId), '브리핑 · 아침 브리핑');

  // 다음 브리핑은 같은 대화에 쌓이고 이름을 바꾸면 제목도 따라감, 대화를 지웠으면 새로 만듦
  const second = await brief({account: t.owner, text: '오늘 날씨와 일정 알려 줘', title: '출근 전', conversationId: first.conversationId});
  assert.equal(second.conversationId, first.conversationId);
  assert.equal(titleOf(first.conversationId), '브리핑 · 출근 전');
  assert.equal(t.messenger.store.listMessages(t.owner.id, first.conversationId, {limit: 10}).messages.length, 4);
  const third = await brief({account: t.owner, text: '오늘 날씨와 일정 알려 줘', title: '출근 전', conversationId: 'gone'});
  assert.notEqual(third.conversationId, first.conversationId);

  // 한 번짜리는 모두 한 대화에
  const once = await brief({account: t.owner, text: '퇴근길 교통 알려 줘', title: '퇴근길 교통 알려 줘', shared: true});
  const again = await brief({account: t.owner, text: '내일 비 오는지 알려 줘', title: '내일 비', shared: true});
  assert.equal(again.conversationId, once.conversationId);
  assert.equal(titleOf(once.conversationId), '한 번짜리 브리핑');
  assert.notEqual(once.conversationId, first.conversationId);
  t.done();
});
