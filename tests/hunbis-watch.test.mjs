import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {createMessengerRoutes, noticeLead} from '../core/hunbis/messenger.mjs';
import {agentIdFor, workerIdFor} from '../core/hunbis/names.mjs';
import {alertPrompt, createWatcher, readVerdict, WATCH_SOURCE, watchTask} from '../core/hunbis/watch.mjs';
import {createWork} from '../core/hunbis/work.mjs';

// 감시 확인: 일꾼에게 확인만 시키고, 알릴 일일 때만 걸어 둔 대화에 하루 글과 알림을 올림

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
  const dir = mkdtempSync(join(tmpdir(), 'haru-watch-'));
  const store = createAccountStore(db);
  const owner = store.createAccount({email: 'owner@example.com', name: '주인', role: 'admin', features: [], provider: 'google', subject: 'g0'});
  const calls = [];
  const notices = [];
  const forgotten = [];
  const walls = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    const call = {model: body.model, session: body.user, text: body.input[0].content[0].text, worker: body.model === `openclaw/${workerIdFor(owner.id)}`};
    calls.push(call);
    return sse(await answer(call));
  };
  const messenger = createMessengerRoutes({db, env: ENV, uploadsDir: dir, fetchImpl, notify: async (userId, message) => { notices.push({userId, ...message}); }, log: () => {}});
  const work = createWork({messenger, env: ENV, fetchImpl, log: () => {}, forgetSession: (agentId, session) => forgotten.push({agentId, session}),
    onLoginWall: (userId, url) => walls.push(url), wait: () => new Promise(resolve => setImmediate(resolve)), outDir: (_userId, id) => join(dir, 'out', id)});
  const watch = createWatcher({messenger, work, wait: () => new Promise(resolve => setImmediate(resolve))});
  const conversation = messenger.store.createConversation({userId: owner.id, title: '선풍기 사기'});
  const texts = id => messenger.store.listMessages(owner.id, id).messages.map(m => `${m.role}:${m.status}:${m.text}`);
  return {owner, calls, notices, forgotten, walls, messenger, work, watch, conversation, texts, done: () => rmSync(dir, {recursive: true, force: true})};
}
const item = (t, more = {}) => ({account: t.owner, id: 'w1', name: '선풍기 가격', task: '손선풍기가 3만 원 아래로 내려가면 알림', conversationId: t.conversation.id, ...more});

test('the verdict line is read by code and taken off the report', () => {
  assert.deepEqual(readVerdict('지금 34,000원이에요.\n알림: 아니오'), {verdict: 'no', text: '지금 34,000원이에요.'});
  assert.deepEqual(readVerdict('29,000원이에요.\n\n- **알림**: 예'), {verdict: 'yes', text: '29,000원이에요.'});
  assert.deepEqual(readVerdict('`알림: 예`'), {verdict: 'yes', text: ''});
  assert.equal(readVerdict('알림: 아니요.').verdict, 'no');
  assert.equal(readVerdict('접속이 막혔어요.\n알림: 확인 못 함').verdict, 'unknown');
  assert.equal(readVerdict('끝 줄이 없는 보고').verdict, 'unknown');
  // 끝 줄만 봄 (본문에 같은 꼴의 줄이 있어도)
  assert.equal(readVerdict('알림: 예\n다시 보니 아니었어요.\n알림: 아니오').verdict, 'no');
});

test('the worker is told to look only, and gets the last result', () => {
  const first = watchTask({task: '가격 확인'});
  assert.match(first, /확인만/);
  assert.match(first, /결제/);
  assert.match(first, /알림: 예/);
  assert.match(first, /처음 확인/);
  const next = watchTask({task: '가격 확인', last: '34,000원', lastAt: 1000, now: 1000 + 60 * 60000});
  assert.match(next, /\[지난번 확인 — 60분 전\]\n34,000원/);
  assert.ok(next.endsWith('[확인할 것]\n가격 확인'));
});

test('nothing to tell: only the worker is asked, no message and no notice', async () => {
  const t = setup(async call => {
    assert.ok(call.worker, '하루를 부르지 않음');
    return '지금 34,000원이에요.\n알림: 아니오';
  });
  const result = await t.watch(item(t));
  assert.deepEqual(result, {ok: true, alert: false, text: '지금 34,000원이에요.'});
  assert.equal(t.calls.length, 1);
  assert.match(t.calls[0].text, /^\[감시 확인\]/);
  assert.deepEqual(t.texts(t.conversation.id), []);
  assert.equal(t.notices.length, 0);
  assert.equal(t.forgotten.length, 1); // 일꾼 세션은 지움
  t.done();
});

test('something to tell: Haru posts it in the conversation the watch was set in, with a notice', async () => {
  const t = setup(async call => (call.worker ? '29,000원으로 내려갔어요. https://shop.example/1\n알림: 예' : '손선풍기가 29,000원으로 내려갔어요.'));
  const result = await t.watch(item(t));
  assert.equal(result.alert, true);
  assert.equal(result.conversationId, t.conversation.id);
  const haru = t.calls.find(call => !call.worker);
  assert.equal(haru.model, `openclaw/${agentIdFor(t.owner.id)}`);
  assert.match(haru.text, /^\[감시 결과\]/);
  assert.match(haru.text, /알렸으니 꺼졌어요/);
  assert.deepEqual(t.texts(t.conversation.id), ['assistant:done:**감시 · 선풍기 가격**\n\n손선풍기가 29,000원으로 내려갔어요.']);
  assert.equal(t.notices.length, 1);
  assert.equal(t.notices[0].title, '감시 알림 · 선풍기 사기');
  assert.equal(noticeLead('아무 글', 'watch'), '감시 알림');
  t.done();
});

test('the conversation is gone: a new "감시 · 이름" conversation is made', async () => {
  const t = setup(async call => (call.worker ? '표가 나왔어요.\n알림: 예' : '표가 나왔어요!'));
  const result = await t.watch(item(t, {conversationId: 'gone', keep: true}));
  assert.notEqual(result.conversationId, t.conversation.id);
  const made = t.messenger.store.getConversation(t.owner.id, result.conversationId);
  assert.equal(made.title, '감시 · 선풍기 가격');
  assert.equal(made.source, WATCH_SOURCE);
  assert.match(t.calls.find(call => !call.worker).text, /계속 켜져 있어요/);
  t.done();
});

test('login needed: told with the login button, the login address is kept by the server only', async () => {
  const t = setup(async call => (call.worker ? '네이버 로그인이 필요해요. 가격 화면 앞에서 멈췄어요.\n알림: 확인 못 함\n로그인 주소: https://nid.naver.com/login' : '네이버 로그인이 필요해요.\n\n[로그인 화면 열기]'));
  const result = await t.watch(item(t));
  assert.equal(result.login, true);
  assert.deepEqual(t.walls, ['https://nid.naver.com/login']);
  const haru = t.calls.find(call => !call.worker);
  assert.doesNotMatch(haru.text, /nid\.naver/);
  assert.match(haru.text, /enabled: true/);
  assert.equal(t.notices[0].title, '로그인이 필요해요 · 선풍기 사기');
  t.done();
});

test('could not check: no message, reported as a failure', async () => {
  const t = setup(async () => null);
  assert.equal((await t.watch(item(t))).ok, false);
  const u = setup(async () => '접속이 막혔어요.\n알림: 확인 못 함');
  assert.equal((await u.watch(item(u))).ok, false);
  assert.deepEqual(u.texts(u.conversation.id), []);
  assert.equal(u.notices.length, 0);
  t.done(); u.done();
});

test('if Haru cannot write it up, the check result is posted as it is', async () => {
  const t = setup(async call => (call.worker ? '29,000원이에요.\n알림: 예' : null));
  await t.watch(item(t));
  assert.deepEqual(t.texts(t.conversation.id), ['assistant:done:**감시 · 선풍기 가격**\n\n29,000원이에요.']);
  assert.match(alertPrompt({id: 'w1', name: '가', task: '나', text: '다', keep: false, login: false}), /새 작업을 시작하지는 마세요/);
  t.done();
});
