import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {createMessengerRoutes, noticeLead} from '../core/hunbis/messenger.mjs';
import {backIdFor, workerIdFor} from '../core/hunbis/names.mjs';
import {alertPrompt, createWatcher, mineTask, NO_ALERT, readVerdict, WATCH_SOURCE, watchTask} from '../core/hunbis/watch.mjs';
import {createWork} from '../core/hunbis/work.mjs';

// 모니터링 확인(웹사이트): 일꾼에게 확인만 시키고, 알릴 일일 때만 걸어 둔 대화에 하루 글과 알림을 올림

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
  const watch = createWatcher({messenger, work, prefetch: {gather: async (_account, text) => `[하루 앱 자료] ${text}`}, wait: () => new Promise(resolve => setImmediate(resolve))});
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
  assert.match(t.calls[0].text, /^\[모니터링 확인\]/);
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
  assert.equal(haru.model, `openclaw/${backIdFor(t.owner.id)}`);
  assert.match(haru.text, /^\[모니터링 결과\]/);
  assert.match(haru.text, /알렸으니 꺼졌어요/);
  assert.deepEqual(t.texts(t.conversation.id), ['assistant:done:**모니터링 · 선풍기 가격**\n\n손선풍기가 29,000원으로 내려갔어요.']);
  assert.equal(t.notices.length, 1);
  assert.equal(t.notices[0].title, '모니터링 알림 · 선풍기 사기');
  assert.equal(noticeLead('아무 글', 'watch'), '모니터링 알림');
  t.done();
});

test('the conversation is gone: a new "모니터링 · 이름" conversation is made', async () => {
  const t = setup(async call => (call.worker ? '표가 나왔어요.\n알림: 예' : '표가 나왔어요!'));
  const result = await t.watch(item(t, {conversationId: 'gone', keep: true}));
  assert.notEqual(result.conversationId, t.conversation.id);
  const made = t.messenger.store.getConversation(t.owner.id, result.conversationId);
  assert.equal(made.title, '모니터링 · 선풍기 가격');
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
  // 일꾼(모델)이 답하지 못함 → 모델 문제(모니터링 실패로 세지 않음) / 일꾼이 답했지만 확인 못 함 → 실패로 셈
  const t = setup(async () => null);
  assert.deepEqual(await t.watch(item(t)).then(r => [r.ok, r.model]), [false, true]);
  const u = setup(async () => '접속이 막혔어요.\n알림: 확인 못 함');
  assert.deepEqual(await u.watch(item(u)).then(r => [r.ok, Boolean(r.model)]), [false, false]);
  assert.deepEqual(u.texts(u.conversation.id), []);
  assert.equal(u.notices.length, 0);
  t.done(); u.done();
});

test('if Haru cannot write it up, the check result is posted as it is', async () => {
  const t = setup(async call => (call.worker ? '29,000원이에요.\n알림: 예' : null));
  await t.watch(item(t));
  assert.deepEqual(t.texts(t.conversation.id), ['assistant:done:**모니터링 · 선풍기 가격**\n\n29,000원이에요.']);
  assert.match(alertPrompt({id: 'w1', name: '가', task: '나', text: '다', keep: false, login: false}), /새 작업을 시작하지는 마세요/);
  t.done();
});

// 모니터링 확인(하루 앱 안의 내 자료): 하루에게 보는 도구만 쓰는 차례로 묻고, 알릴 것이 없으면 아무것도 안 올림
const mine = (t, more = {}) => item(t, {name: '메일 챙기기', task: '답장해야 할 메일이 오면 알림', look: 'mine', ...more});

test('my own data, nothing to tell: Haru is asked (not the worker), nothing is posted, the status line is kept', async () => {
  const t = setup(async call => {
    assert.ok(!call.worker, '일꾼을 부르지 않음');
    return `새로 온 메일 중에 답장할 것은 없어요. \`${NO_ALERT}\``;
  });
  const result = await t.watch(mine(t, {last: '어제는 없었어요.', lastAt: Date.now() - 60000}));
  assert.deepEqual(result, {ok: true, alert: false, text: '새로 온 메일 중에 답장할 것은 없어요.', conversationId: t.conversation.id});
  assert.equal(t.calls.length, 1);
  assert.match(t.calls[0].text, /^\[모니터링 확인\]/);
  assert.match(t.calls[0].text, /\[지난번 확인 — 1분 전\]\n어제는 없었어요\./);
  assert.ok(t.calls[0].text.includes('[하루 앱 자료] 답장해야 할 메일이 오면 알림')); // 확인할 것에 맞는 자료는 서버가 먼저 받아 줌
  assert.deepEqual(t.texts(t.conversation.id), []);
  assert.equal(t.notices.length, 0);
  assert.equal(t.messenger.store.pendingReply(t.owner.id), null); // 답하던 글이 남지 않음
  t.done();
});

test('my own data, something to tell: posted in the conversation it was set in, with a notice', async () => {
  const t = setup(async () => '김 선생님이 보낸 “상담 일정” 메일에 답장이 필요해 보여요. 초안을 써 둘까요?');
  const result = await t.watch(mine(t));
  assert.equal(result.alert, true);
  assert.equal(result.text, '김 선생님이 보낸 “상담 일정” 메일에 답장이 필요해 보여요. 초안을 써 둘까요?');
  assert.deepEqual(t.texts(t.conversation.id), ['assistant:done:**모니터링 · 메일 챙기기**\n\n김 선생님이 보낸 “상담 일정” 메일에 답장이 필요해 보여요. 초안을 써 둘까요?']);
  assert.equal(t.notices[0].title, '모니터링 알림 · 선풍기 사기');
  t.done();
});

test('my own data: Haru cannot answer or says nothing → a failed check, nothing posted', async () => {
  const t = setup(async () => null);
  assert.deepEqual(await t.watch(mine(t)).then(r => [r.ok, r.model]), [false, true]); // 답이 아예 안 옴 → 모델 문제
  const u = setup(async () => NO_ALERT);
  assert.deepEqual(await u.watch(mine(u)).then(r => [r.ok, Boolean(r.model)]), [false, false]); // 상태 한 줄도 없이 표시만 → 실패로 셈
  assert.deepEqual(t.texts(t.conversation.id), []);
  assert.equal(t.notices.length, 0);
  t.done(); u.done();
});

test('my own data: during that turn the server marks the talk read-only, and only then', async () => {
  let during = null;
  const t = setup(async () => { during = t.messenger.backRun(t.owner.id)?.readOnly; return `없어요. ${NO_ALERT}`; });
  assert.equal(t.messenger.backRun(t.owner.id), null);
  await t.watch(mine(t));
  assert.equal(during, true);
  assert.equal(t.messenger.backRun(t.owner.id), null);
  // 웹사이트 확인 결과를 전하는 차례는 읽기 전용이 아님(평소 답과 같음)
  const hint = mineTask({name: '가', task: '나'});
  assert.match(hint, /보는 도구만/);
  assert.match(hint, /제안만/);
  assert.ok(hint.includes(NO_ALERT));
  assert.match(hint, /알리면 이 모니터링은 꺼져요/);
  assert.match(mineTask({name: '가', task: '나', keep: true}), /계속 켜져 있어요/);
  t.done();
});
