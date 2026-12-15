import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAccountStore} from '../core/account-store.mjs';
import {HUNBIS} from '../core/auth/access.mjs';
import {openDb} from '../core/db.mjs';
import {collectTools} from '../core/hunbis/mcp.mjs';
import {createMessengerRoutes} from '../core/hunbis/messenger.mjs';
import {agentIdFor, workerIdFor} from '../core/hunbis/names.mjs';
import {contextText, CONTEXT_MAX, createWork, naverHint, naverProfile, LONG_RESULT, placeDocs, reportPrompt, TASK_MAX, WORK_HINT, WORK_MAX, WORK_SAY, REDO_SAY, APPROVE_MARK, APPROVE_MS, saidApproval} from '../core/hunbis/work.mjs';
import {DOC_TYPES, docNote} from '../core/hunbis/messenger.mjs';
import {workerInstructions, workerTools, agentInstructions, sandboxState, sandboxWanted, WORKER_SANDBOX, SANDBOX_IMAGE} from '../scripts/hunbis-sync.mjs';

// 하루의 뒤 작업: 하루가 작업을 시작하면 일꾼 비서에게 시키고, 끝나면 그 대화에 하루의 글로 결과를 올림

const ENV = {OPENCLAW_GATEWAY_TOKEN: 'gw-test'};

const sse = text => new Response(new ReadableStream({
  start(controller) {
    const line = event => controller.enqueue(new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
    if (text === null) line({type: 'response.failed', response: {error: {message: 'boom'}}});
    else line({type: 'response.output_text.delta', delta: text});
    controller.close();
  },
}), {status: 200, headers: {'Content-Type': 'text/event-stream'}});

// answer({model, text, call}) → 답 글(null이면 실패). 하루가 답하는 도중에 도구를 부르는 것은 answer 안에서 work.start를 불러 흉내 냄
function setup(answer) {
  const db = openDb(':memory:');
  const dir = mkdtempSync(join(tmpdir(), 'haru-work-'));
  const store = createAccountStore(db);
  const owner = store.createAccount({email: 'owner@example.com', name: '주인', role: 'admin', features: [], provider: 'google', subject: 'g0'});
  const calls = [];
  const notices = [];
  const forgotten = [];
  const t = {db, store, owner, calls, notices, forgotten, dir, done: () => rmSync(dir, {recursive: true, force: true})};
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    const call = {model: body.model, session: body.user, text: body.input[0].content[0].text, parts: body.input[0].content};
    calls.push(call);
    return sse(await answer(call, t));
  };
  t.messenger = createMessengerRoutes({db, env: ENV, uploadsDir: dir, fetchImpl, notify: async (userId, message) => { notices.push({userId, ...message}); }, log: () => {}});
  t.work = createWork({messenger: t.messenger, env: ENV, fetchImpl, log: () => {}, forgetSession: (agentId, session) => forgotten.push({agentId, session}),
    wait: () => new Promise(resolve => setImmediate(resolve)), outDir: (_userId, id) => join(dir, 'out', id),
    mailBoxes: () => t.boxes || 0, onMailKey: async (account, key) => { if (t.mailFail) throw Object.assign(new Error(t.mailFail), {kind: 'auth'}); (t.linked ||= []).push({userId: account.id, ...key}); },
    pdfMaker: {fromMarkdown: async (markdown, title) => Buffer.from(`%PDF-${title}:${markdown}`)}});
  t.tool = name => t.work.toolModule.tools.find(tool => tool.name === name);
  t.texts = conversationId => t.messenger.store.listMessages(owner.id, conversationId).messages.map(m => `${m.role}:${m.status}:${m.text}`);
  return t;
}

test('work started mid-answer runs on the worker and the result comes back as a Haru message', async () => {
  const t = setup(async (call, t) => {
    if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) return '완성한 글: 겨울 여행기';
    if (call.text.startsWith('[작업 결과]')) return '여행기 초안을 다 썼어요.\n\n겨울 여행기';
    // 하루가 답하는 도중 도구를 부름
    const result = t.tool('work_start').run({args: {task: '겨울 여행 블로그 글을 500자로 써 줘'}, account: t.owner});
    assert.deepEqual(result, {started: true, say: WORK_SAY});
    return WORK_SAY;
  });
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '블로그 글 좀 써 줘', source: 'app'});
  const first = await chat.run();
  assert.equal(first.reply.text, WORK_SAY);
  assert.equal(first.started, true);
  t.messenger.notifyReply(t.owner, chat.conversation, first); // 화면을 안 보고 있어도 작업 시작 말에는 알림 없음
  assert.equal(t.notices.length, 0);
  await t.work.settled();

  assert.deepEqual(t.texts(chat.conversation.id), ['user:done:블로그 글 좀 써 줘', `assistant:done:${WORK_SAY}`, 'assistant:done:여행기 초안을 다 썼어요.\n\n겨울 여행기']);
  const worker = t.calls.find(c => c.model === `openclaw/${workerIdFor(t.owner.id)}`);
  assert.ok(worker.text.startsWith(WORK_HINT) && worker.text.endsWith('겨울 여행 블로그 글을 500자로 써 줘'));
  assert.match(worker.session, /^haru-work-[0-9a-f]{12}$/);
  assert.deepEqual(t.forgotten, [{agentId: workerIdFor(t.owner.id), session: worker.session}], '일꾼 세션은 끝나면 지움');
  const report = t.calls.at(-1);
  assert.equal(report.model, `openclaw/${agentIdFor(t.owner.id)}`);
  assert.equal(report.session, chat.conversation.session, '결과는 같은 대화의 하루에게');
  assert.match(report.text, /완성한 글: 겨울 여행기/);
  assert.match(report.text, /하루 자신이 한 일로/);
  // 앱을 보고 있지 않으니 알림 (꼬리표는 매번 다르게)
  assert.equal(t.notices.length, 1);
  assert.equal(t.notices[0].url, `/hunbis/?c=${chat.conversation.id}`);
  assert.match(t.notices[0].tag, /^hunbis-work-/);
  assert.match(t.notices[0].body, /^여행기 초안을 다 썼어요/);
  assert.equal(t.work.count(t.owner.id, chat.conversation.id), 0);
  t.done();
});

test('a failed worker or a Haru that cannot report still leaves a message', async () => {
  const t = setup(async (call, t) => {
    if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) return call.text.includes('실패할 일') ? null : '찾은 내용';
    if (call.text.startsWith('[작업 결과]')) return call.text.includes('작업을 끝내지 못했어요') ? '죄송해요, 끝내지 못했어요.' : null;
    t.work.start(t.owner, call.text.includes('실패') ? '실패할 일' : '찾아 줘');
    return WORK_SAY;
  });
  const one = await t.messenger.startChat({account: t.owner, conversation: null, text: '실패 시험', source: 'app'});
  await one.run();
  await t.work.settled();
  assert.equal(t.texts(one.conversation.id).at(-1), 'assistant:done:죄송해요, 끝내지 못했어요.');
  assert.match(t.calls.at(-1).text, /작업을 끝내지 못했어요\. 이유: /);

  const two = await t.messenger.startChat({account: t.owner, conversation: null, text: '정리해 줘', source: 'app'});
  await two.run();
  await t.work.settled();
  assert.equal(t.texts(two.conversation.id).at(-1), 'assistant:done:작업이 끝났어요.\n\n찾은 내용', '하루가 정리하지 못하면 결과를 그대로');
  t.done();
});

test('files the worker leaves in its out folder are attached to the result, and the attachment the user sent goes to the worker', async () => {
  const t = setup(async (call, t) => {
    if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) {
      const out = join(t.dir, 'out', call.text.match(/out[/]([0-9a-f]{12})[/]/)[1]);
      t.out = out;
      assert.ok(existsSync(out), '폴더는 미리 만들어 둠');
      writeFileSync(join(out, '여행기.md'), '# 겨울 여행기');
      writeFileSync(join(out, '표.csv'), 'a,b;1,2');
      writeFileSync(join(out, '실행.exe'), 'x');
      writeFileSync(join(out, '보고서.docx.md'), '# 보고서');
      writeFileSync(join(out, '가계부.xlsx.csv'), '항목,금액;기차,55000'.replace(';', String.fromCharCode(10)));
      writeFileSync(join(out, '틀린표.xlsx.json'), '{not json');
      writeFileSync(join(out, '발표.pptx.md'), '# 발표');
      writeFileSync(join(out, '안내문.pdf.md'), '# 안내문');
      writeFileSync(join(out, '빈.txt'), '');
      return '여행기.md와 표.csv를 만들었습니다.';
    }
    if (call.text.startsWith('[작업 결과]')) return '여행기를 다 썼고 파일을 첨부했어요.';
    t.work.start(t.owner, '여행기를 파일로 만들어 줘');
    return WORK_SAY;
  });
  // 사용자가 파일을 올리고 부탁
  const upload = t.messenger.store.addFile({userId: t.owner.id, name: '메모.txt', mime: 'text/plain', size: 4});
  const {mkdirSync} = await import('node:fs');
  const {slugFor} = await import('../core/hunbis/names.mjs');
  mkdirSync(join(t.dir, slugFor(t.owner.id)), {recursive: true});
  writeFileSync(join(t.dir, slugFor(t.owner.id), upload.id), 'memo');
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '이 메모로 여행기 써 줘', files: [upload], source: 'app'});
  await chat.run();
  await t.work.settled();

  const worker = t.calls.find(c => c.model === `openclaw/${workerIdFor(t.owner.id)}`);
  assert.equal(worker.parts.length, 2, '글 + 사용자가 준 파일');
  assert.equal(worker.parts[1].type, 'input_file');
  assert.equal(worker.parts[1].source.filename, '메모.txt');
  assert.match(worker.text, /사용자가 준 파일을 함께 보내요/);

  const report = t.calls.at(-1);
  assert.ok(report.text.includes('): 가계부.xlsx, 발표.pptx, 보고서.docx, 안내문.pdf, 여행기.md, 표.csv'), '만든 파일 이름을 하루에게 알림 (워드·엑셀은 바꾼 이름)');
  assert.ok(report.text.includes('): 빈.txt, 실행.exe, 틀린표.xlsx.json'), '못 준 파일도 알림');
  const last = t.messenger.store.listMessages(t.owner.id, chat.conversation.id).messages.at(-1);
  assert.equal(last.text, '여행기를 다 썼고 파일을 첨부했어요.');
  assert.deepEqual(last.files.map(f => f.name), ['가계부.xlsx', '발표.pptx', '보고서.docx', '안내문.pdf', '여행기.md', '표.csv']);
  assert.match(last.files[0].mime, /spreadsheetml/);
  assert.match(last.files[1].mime, /presentationml/);
  assert.match(last.files[2].mime, /wordprocessingml/);
  assert.equal(readFileSync(join(t.dir, slugFor(t.owner.id), last.files[3].id), 'utf8'), '%PDF-안내문:# 안내문');
  for (const file of last.files.slice(0, 3)) assert.equal(readFileSync(join(t.dir, slugFor(t.owner.id), file.id)).subarray(0, 2).toString(), 'PK', '오피스 파일(ZIP 묶음)로 바뀜');
  assert.equal(readFileSync(join(t.dir, slugFor(t.owner.id), last.files[4].id), 'utf8'), '# 겨울 여행기');
  assert.ok(!existsSync(t.out), '결과 폴더는 옮긴 뒤 지움');
  t.done();
});

test('work needs a conversation in progress, a task, and stays within the limit', async () => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const t = setup(async (call, t) => {
    if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) { await held; return '끝'; }
    if (call.text.startsWith('[작업 결과]')) return '끝났어요';
    for (let i = 0; i < WORK_MAX; i += 1) t.work.start(t.owner, `일 ${i}`);
    assert.throws(() => t.work.start(t.owner, '하나 더'), {status: 409});
    assert.throws(() => t.work.start(t.owner, '  '), {status: 400});
    assert.throws(() => t.work.start(t.owner, 'ㄱ'.repeat(TASK_MAX + 1)), {status: 400});
    return WORK_SAY;
  });
  assert.throws(() => t.work.start(t.owner, '대화 밖에서'), {status: 409}, '하루가 답하는 중이 아니면 시작 못 함');
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '세 가지 해 줘', source: 'app'});
  await chat.run();
  assert.equal(t.work.count(t.owner.id, chat.conversation.id), WORK_MAX);
  const listed = t.tool('work_list').run({account: t.owner});
  assert.deepEqual(listed.working.map(w => w.task), ['일 0', '일 1', '일 2']);
  release();
  await t.work.settled();
  assert.equal(t.work.count(t.owner.id, chat.conversation.id), 0);
  assert.equal(t.texts(chat.conversation.id).filter(line => line === 'assistant:done:끝났어요').length, WORK_MAX);
  t.done();
});

test('the result is dropped quietly when the conversation is gone or Haru is turned off', async () => {
  const t = setup(async (call, t) => {
    if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) return '끝';
    if (call.text.startsWith('[작업 결과]')) return '끝났어요';
    t.work.start(t.owner, '일');
    return WORK_SAY;
  });
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '해 줘', source: 'app'});
  t.messenger.store.deleteConversation(t.owner.id, chat.conversation.id);
  await chat.run();
  await t.work.settled();
  assert.equal(t.notices.length, 0);
  assert.equal(t.calls.filter(c => c.text.startsWith('[작업 결과]')).length, 0);
  t.done();
});

test('work tools belong to the hunbis permission and the worker cannot reach Haru tools', () => {
  const t = setup(async () => '');
  assert.deepEqual(collectTools([t.work.toolModule]).map(tool => `${tool.module}:${tool.fullName}`), [`${HUNBIS}:hunbis_work_start`, `${HUNBIS}:hunbis_work_stop`, `${HUNBIS}:hunbis_work_list`]);
  const tools = workerTools(['haru-aaa', 'haru-bbb']);
  for (const denied of ['group:runtime', 'group:automation', 'group:nodes', 'group:agents', 'group:sessions', 'group:messaging', 'terminal', 'file_fetch', 'file_write', 'haru-aaa__*', 'haru-bbb__*']) assert.ok(tools.deny.includes(denied), denied);
  assert.ok(!tools.deny.includes('browser') && !tools.deny.includes('group:ui') && !tools.deny.includes('group:fs'));
  assert.equal(tools.fs.workspaceOnly, true);
  assert.match(workerInstructions(), /작업 폴더 안에만/);
  const haru = agentInstructions({name: '주인'});
  assert.ok(haru.includes(WORK_SAY), '하루 안내의 시작 말은 도구가 주는 말과 같음');
  assert.match(haru, /hunbis_work_start/);
  t.done();
});

test('the worker gets the recent conversation, so Haru does not have to copy it into the task', async () => {
  let round = 0;
  const t = setup(async ({model, text}) => {
    if (model.includes(workerIdFor(t.owner.id))) return 'PDF로 만들었어요.';
    if (text.includes('[작업 결과]')) return '끝났어요.';
    round += 1;
    if (round === 1) return '# 해설\n아주 긴 해설 본문';
    t.work.start(t.owner, '바로 앞의 해설 전체를 PDF로');
    return WORK_SAY;
  });
  const first = await t.messenger.startChat({account: t.owner, conversation: null, text: '설명해 줘', files: [], source: 'app'});
  await first.run();
  await new Promise(resolve => setTimeout(resolve, 5)); // 답 글의 시각은 보낸 글 +1ms — 같은 순간에 이어 보내면 순서가 뒤집힘
  const second = await t.messenger.startChat({account: t.owner, conversation: first.conversation, text: '이 결과를 pdf로 만들어 줘', files: [], source: 'app'});
  await second.run();
  await t.work.settled();
  const worker = t.calls.find(c => c.model === `openclaw/${workerIdFor(t.owner.id)}`);
  assert.ok(worker.text.includes('<사용자>\n설명해 줘\n\n<하루>\n# 해설\n아주 긴 해설 본문\n\n<사용자>\n이 결과를 pdf로 만들어 줘\n[앞 내용 끝]\n\n[할 일]\n바로 앞의 해설 전체를 PDF로'), worker.text);
  t.done();

  // 길면 최근 글부터 한도까지, 작업 시작 말·답하는 중인 글은 뺌
  const big = 'ㄱ'.repeat(CONTEXT_MAX);
  const text = contextText([{role: 'assistant', status: 'done', text: '오래된 글'}, {role: 'assistant', status: 'done', text: big}, {role: 'assistant', status: 'done', text: WORK_SAY}, {role: 'assistant', status: 'pending', text: ''}]);
  assert.ok(text.includes(big) && !text.includes('오래된 글') && !text.includes(WORK_SAY));
  assert.equal(contextText([]), '');
});

test('the start line reaches the screen as soon as the tool is called', async () => {
  const seen = [];
  const t = setup(async ({model, text, onDelta}) => {
    if (model.includes(workerIdFor(t.owner.id))) return '했어요.';
    if (text.includes('[작업 결과]')) return '끝났어요.';
    t.work.toolModule.tools[0].run({args: {task: '조사'}, account: t.owner});
    seen.push('도구 뒤');
    onDelta?.(WORK_SAY); // 모델이 뒤늦게 같은 말을 씀 → 화면에는 겹쳐 가지 않음
    return WORK_SAY;
  });
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '조사해 줘', files: [], source: 'app'});
  const result = await chat.run(piece => seen.push(piece), event => seen.push(event));
  await t.work.settled();
  assert.equal(seen[0].works.length, 1, '작업 카드에 보일 작업 목록도 함께');
  assert.equal(seen[0].works[0].task, seen[0].works[0].task.slice(0, 200));
  assert.deepEqual([{type: seen[0].type, working: seen[0].working}, ...seen.slice(1)], [{type: 'working', working: 1}, WORK_SAY, '도구 뒤']); // 작업하는 중 표시도 같은 순간에
  assert.equal(result.reply.text, WORK_SAY);
  assert.equal(t.messenger.sayNow(t.owner.id, '답하는 중이 아니면 아무 일도 없음'), undefined);
  t.done();
});

test('a long result is not rewritten by Haru: a short lead plus the result as it is', async () => {
  const long = `# 정리
${'내용이 깁니다. '.repeat(200)}`;
  const t = setup(async ({model, text}) => {
    if (model.includes(workerIdFor(t.owner.id))) return long;
    if (text.includes('[작업 결과]')) return '정리를 마쳤어요. 핵심은 세 가지예요.';
    t.work.start(t.owner, '길게 정리');
    return WORK_SAY;
  });
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '정리해 줘', files: [], source: 'app'});
  await chat.run();
  await t.work.settled();
  const prompt = t.calls.find(c => c.text.startsWith('[작업 결과]')).text;
  assert.match(prompt, /다시 쓰거나 요약해 늘어놓지 말고/);
  assert.ok(prompt.includes(long), '하루의 대화 기억에는 결과 전체가 들어감');
  const last = t.messenger.store.listMessages(t.owner.id, chat.conversation.id, {limit: 5}).messages.at(-1);
  assert.equal(last.text, `정리를 마쳤어요. 핵심은 세 가지예요.

${long}`);
  assert.ok(long.length > LONG_RESULT);
  assert.doesNotMatch(reportPrompt({task: 'x', ok: true, text: '짧은 결과'}), /다시 쓰거나/);
  t.done();
});

test('document files go to the worker as files, and Haru only gets a note', async () => {
  const t = setup(async ({model, text}) => {
    if (model.includes(workerIdFor(t.owner.id))) return '읽었어요.';
    if (text.includes('[작업 결과]')) return '다 읽었어요.';
    t.work.start(t.owner, '첨부한 워드 파일 요약');
    return WORK_SAY;
  });
  const {mkdirSync} = await import('node:fs');
  const {slugFor} = await import('../core/hunbis/names.mjs');
  const docx = Object.keys(DOC_TYPES).find(mime => mime.includes('wordprocessing'));
  const upload = t.messenger.store.addFile({userId: t.owner.id, name: '계획서.docx', mime: docx, size: 4});
  mkdirSync(join(t.dir, slugFor(t.owner.id)), {recursive: true});
  writeFileSync(join(t.dir, slugFor(t.owner.id), upload.id), 'PK-docx');
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '이 파일 요약해 줘', files: [upload], source: 'app'});
  await chat.run();
  await t.work.settled();

  // 하루: 파일 내용 대신 안내 글 (모델이 못 읽는 형식을 보내지 않음)
  const haru = t.calls.find(c => c.model === `openclaw/${agentIdFor(t.owner.id)}`);
  assert.ok(haru.parts.every(part => part.type === 'input_text'));
  assert.match(haru.parts[1].text, /계획서.docx — 워드 파일/);
  assert.match(docNote({name: 'a.hwp', mime: 'application/x-hwp'}), /한글 파일.*hunbis_work_start/);
  // 일꾼: 작업 폴더의 in/<작업 id>/ 에 넣었다는 안내, 파일 내용은 요청에 안 실음
  const worker = t.calls.find(c => c.model === `openclaw/${workerIdFor(t.owner.id)}`);
  assert.equal(worker.parts.length, 1);
  assert.match(worker.text, /in\/[0-9a-f]{12}\/ 에 있어요: 계획서\.docx/);
  t.done();

  // 이름은 폴더 밖으로 못 나가고, 겹치면 번호가 붙음
  const dir = mkdtempSync(join(tmpdir(), 'haru-in-'));
  const hint = await placeDocs(join(dir, 'in', 'abc'), 'abc', [{name: '..\\..\\evil.docx', data: Buffer.from('1')}, {name: '표.xlsx', data: Buffer.from('2')}, {name: '표.xlsx', data: Buffer.from('3')}]);
  assert.deepEqual(readdirSync(join(dir, 'in', 'abc')).sort(), ['_.._evil.docx', '표-2.xlsx', '표.xlsx'].sort());
  assert.deepEqual(readdirSync(dir), ['in']);
  assert.match(hint, /표.xlsx, 표-2.xlsx/);
  assert.equal(await placeDocs(join(dir, 'none'), 'x', []), '');
  rmSync(dir, {recursive: true, force: true});
});

test('the worker runs commands only inside the sandbox', () => {
  // 격리가 꺼져 있으면 명령 실행 묶음 전체가 막힘
  const plain = workerTools(['haru-aaa']);
  assert.ok(plain.deny.includes('group:runtime'));
  assert.equal(plain.sandbox, undefined);

  // 격리가 켜지면 명령 실행만 열리고, 방 밖 실행·모델 쪽 코드 실행·하루 도구·다른 묶음은 그대로 막힘
  const boxed = workerTools(['haru-aaa'], {sandbox: true});
  assert.ok(!boxed.deny.includes('group:runtime'));
  for (const denied of ['code_execution', 'group:automation', 'group:nodes', 'group:agents', 'group:sessions', 'group:messaging', 'terminal', 'haru-aaa__*']) assert.ok(boxed.deny.includes(denied), denied);
  assert.deepEqual(boxed.elevated, {enabled: false});
  assert.equal(boxed.fs.workspaceOnly, true);
  assert.ok(boxed.sandbox.tools.alsoAllow.includes('web_search'));
  for (const name of boxed.sandbox.tools.alsoAllow) assert.ok(!['exec', 'process', 'nodes', 'computer'].includes(name), name);

  // 방: 모든 대화가 격리되고, 인터넷이 없고, 작업 폴더만 연결됨
  assert.equal(WORKER_SANDBOX.mode, 'all');
  assert.equal(WORKER_SANDBOX.docker.network, 'none');
  assert.equal(WORKER_SANDBOX.docker.image, SANDBOX_IMAGE);
  assert.equal(WORKER_SANDBOX.docker.binds, undefined);
  assert.match(readFileSync(new URL('../scripts/worker-sandbox/Dockerfile', import.meta.url), 'utf8'), new RegExp(`docker build -t ${SANDBOX_IMAGE} `));

  // 도커가 없거나 방 이미지가 없으면 끔, 도커가 꺼져 있어 모르면 지금 설정대로
  const fail = stderr => () => { throw Object.assign(new Error('x'), {stderr}); };
  assert.equal(sandboxState({env: {}, exists: () => false}), 'missing');
  assert.equal(sandboxState({env: {HARU_WORKER_SANDBOX: '0'}, exists: () => true, run: () => 'ok'}), 'missing');
  assert.equal(sandboxState({env: {}, exists: () => true, run: () => 'ok'}), 'ready');
  assert.equal(sandboxState({env: {}, exists: () => true, run: fail('Error response from daemon: No such image: x')}), 'missing');
  assert.equal(sandboxState({env: {}, exists: () => true, run: fail('error during connect: the docker daemon is not running')}), 'unknown');
  assert.equal(sandboxWanted('ready', undefined), true);
  assert.equal(sandboxWanted('missing', {sandbox: {mode: 'all'}}), false);
  assert.equal(sandboxWanted('unknown', {sandbox: {mode: 'all'}}), true);
  assert.equal(sandboxWanted('unknown', {}), false);
  assert.match(workerInstructions(), /격리된 방/);
});

test('only an account with a logged-in Naver profile gets the Naver rules, and they stop before payment or booking', async () => {
  assert.equal(naverProfile({}, {email: 'owner@example.com'}), '');
  assert.equal(naverProfile({HARU_NAVER_PROFILES: 'other@example.com=shop-a, Owner@Example.com = haru-shop'}, {email: 'owner@example.com'}), 'haru-shop');
  assert.equal(naverProfile({HARU_NAVER_PROFILES: 'other@example.com=shop-a'}, {email: 'owner@example.com'}), '');
  assert.equal(naverProfile({HARU_NAVER_PROFILES: 'owner@example.com=bad name"'}, {email: 'owner@example.com'}), ''); // 이상한 이름은 안 씀
  assert.equal(naverProfile({HARU_NAVER_PROFILES: '=haru-shop'}, {email: ''}), '');
  assert.equal(naverHint(''), '');
  const hint = naverHint('haru-shop');
  for (const need of [/profile 값을 "haru-shop"/, /naver\.com 으로 끝나는 곳만/, /search\.naver\.com/, /마지막 단추 바로 앞에서 멈추고/, /하루 서버가 붙인 \[승인\] 줄이 있을 때만/, /비밀번호·인증 번호는 묻지도 넣지도/, /돌아가는 길을 찾지 않아요/]) assert.match(hint, need);

  const run = async env => {
    const t = setup(async (call, t) => {
      if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) return '담았어요';
      if (call.text.startsWith('[작업 결과]')) return '담았어요.';
      t.tool('work_start').run({args: {task: '볼펜 장바구니에 담아 줘'}, account: t.owner});
      return WORK_SAY;
    });
    Object.assign(ENV, env);
    try {
      await (await t.messenger.startChat({account: t.owner, conversation: null, text: '볼펜 담아 줘', source: 'app'})).run();
      await t.work.settled();
      return t.calls.find(call => call.model === `openclaw/${workerIdFor(t.owner.id)}`).text;
    } finally {
      delete ENV.HARU_NAVER_PROFILES;
      t.done();
    }
  };
  assert.match(await run({HARU_NAVER_PROFILES: 'owner@example.com=haru-shop'}), /\[네이버\] 이 사용자의 네이버는 브라우저 프로필 "haru-shop"/);
  assert.doesNotMatch(await run({HARU_NAVER_PROFILES: 'someone@example.com=haru-shop'}), /\[네이버\]/); // 다른 계정의 프로필은 안 알려 줌
});

test('같은 계정의 작업은 일꾼에게 한 번에 하나씩 맡김 (겹치면 먼저 돌던 작업의 브라우저가 끊김)', async () => {
  let active = 0;
  let most = 0;
  const order = [];
  const t = setup(async (call, t) => {
    if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) {
      active += 1; most = Math.max(most, active);
      order.push(call.text.includes('일 가') ? '가' : '나');
      for (let i = 0; i < 5; i += 1) await new Promise(resolve => setImmediate(resolve));
      active -= 1;
      if (call.text.includes('일 가')) throw new Error('앞 작업이 실패해도 뒤 작업은 돎');
      return '끝';
    }
    if (call.text.startsWith('[작업 결과]')) return '끝났어요';
    t.work.start(t.owner, '일 가');
    t.work.start(t.owner, '일 나');
    return WORK_SAY;
  });
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '두 가지 해 줘', source: 'app'});
  await chat.run();
  await t.work.settled();
  assert.equal(most, 1, '일꾼에게 동시에 둘을 맡기지 않음');
  assert.deepEqual(order, ['가', '나'], '시작한 순서대로');
  assert.equal(t.work.count(t.owner.id, chat.conversation.id), 0);
  t.done();
});

test('작업 멈추기: 중지하면 결과 글이 올라오지 않고 일꾼 세션은 지움', async () => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const t = setup(async (call, t) => {
    if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) { await held; return '다 했어요'; }
    if (call.text.startsWith('[작업 결과]')) return '끝났어요';
    t.work.start(t.owner, '오래 걸리는 일');
    return WORK_SAY;
  });
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '해 줘', source: 'app'});
  await chat.run();
  const [shown] = t.work.list(t.owner.id, chat.conversation.id);
  assert.equal(shown.task, '오래 걸리는 일');
  assert.equal(t.work.stop(t.owner, {id: 'nope'}).length, 0, '없는 작업');
  assert.equal(t.work.stop(t.owner, {id: shown.id}).length, 1);
  assert.equal(t.work.count(t.owner.id, chat.conversation.id), 0, '멈추면 바로 목록에서 빠짐');
  assert.equal(t.work.stop(t.owner, {id: shown.id}).length, 0, '이미 멈춘 작업');
  release();
  await t.work.settled();
  assert.deepEqual(t.texts(chat.conversation.id), ['user:done:해 줘', `assistant:done:${WORK_SAY}`], '멈춘 작업의 결과는 올리지 않음');
  assert.equal(t.forgotten.length, 1);
  t.done();
});

test('고쳐서 다시 시작(replace): 하던 작업을 멈추고 새 작업에 앞 작업을 알려 줌', async () => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let turn = 0;
  const t = setup(async (call, t) => {
    if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) {
      if (call.text.includes('[앞서 멈춘 작업]')) return '검은색으로 담았어요';
      await held;
      return '흰색으로 담았어요';
    }
    if (call.text.startsWith('[작업 결과]')) return '담았어요';
    turn += 1;
    if (turn === 1) {
      t.tool('work_start').run({args: {task: '손선풍기 담기'}, account: t.owner});
      return WORK_SAY;
    }
    const result = t.tool('work_start').run({args: {task: '손선풍기 검은색으로 담기', replace: true}, account: t.owner});
    assert.deepEqual(result, {started: true, stopped: 1, say: REDO_SAY});
    return REDO_SAY;
  });
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '손선풍기 담아 줘', source: 'app'});
  await chat.run();
  const again = await t.messenger.startChat({account: t.owner, conversation: chat.conversation, text: '검은색으로 해 줘', source: 'app'});
  await again.run();
  assert.deepEqual(t.work.list(t.owner.id, chat.conversation.id).map(w => w.task), ['손선풍기 검은색으로 담기'], '앞 작업은 멈추고 새 작업만 남음');
  release();
  await t.work.settled();
  const workers = t.calls.filter(c => c.model === `openclaw/${workerIdFor(t.owner.id)}`);
  assert.equal(workers.length, 2);
  assert.ok(workers[1].text.includes('[앞서 멈춘 작업]') && workers[1].text.includes('"손선풍기 담기"'));
  assert.ok(!workers[1].text.includes(REDO_SAY), '다시 시작한다는 말은 앞 대화로 넘기지 않음');
  const texts = t.texts(chat.conversation.id);
  assert.equal(texts.filter(line => line === 'assistant:done:담았어요').length, 1, '결과는 새 작업 것 하나만');
  t.done();
});

test('승인 단추: 눌렀다는 기록이 있어야 다음 작업에 [승인] 줄이 붙고, 한 번만 쓰임', async () => {
  let turn = 0;
  const t = setup(async (call, t) => {
    if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) return call.text.startsWith('[승인]') ? '결제 화면 앞까지 갔어요' : '주문서를 준비했어요. 이대로 진행할까요?';
    if (call.text.startsWith('[작업 결과]')) return call.text.includes('이대로 진행할까요') ? `볼펜 1개 1,000원이에요.\n\n${APPROVE_MARK}` : '끝났어요';
    turn += 1;
    t.tool('work_start').run({args: {task: `볼펜 주문 ${turn}`}, account: t.owner});
    return WORK_SAY;
  });
  const say = async (conversation, text) => {
    const chat = await t.messenger.startChat({account: t.owner, conversation, text, source: 'app'});
    await chat.run();
    await t.work.settled();
    return chat;
  };
  const chat = await say(null, '볼펜 주문해 줘');
  const conversationId = chat.conversation.id;
  const ask = t.calls.find(c => c.text.startsWith('[작업 결과]'));
  assert.ok(ask.text.includes(APPROVE_MARK), '승인을 기다리는 결과면 하루에게 승인 단추 표시를 적게 함');
  const card = t.messenger.store.listMessages(t.owner.id, conversationId).messages.at(-1);
  assert.ok(card.text.includes(APPROVE_MARK));
  assert.throws(() => t.work.approve(t.owner, {conversationId, messageId: 'other'}), {status: 409});
  assert.deepEqual(t.work.approve(t.owner, {conversationId, messageId: card.id}), {approved: true});

  await say(chat.conversation, '승인했어요. 진행해 주세요.');
  const workers = t.calls.filter(c => c.model === `openclaw/${workerIdFor(t.owner.id)}`);
  assert.ok(!workers[0].text.includes('[승인] <사용자>'), '단추를 누르기 전 작업에는 없음');
  assert.ok(workers[1].text.startsWith('[승인] <사용자>') && workers[1].text.split('[하루가 맡긴 작업]')[0].includes('주문서를 준비했어요. 이대로 진행할까요?'), '승인한 내용 = 일꾼이 정리해 올린 원래 보고');
  assert.ok(!workers[1].text.split('[할 일]')[0].includes(APPROVE_MARK), '단추 표시는 떼고 넘김');
  assert.throws(() => t.work.approve(t.owner, {conversationId, messageId: card.id}), {status: 409}, '그 뒤로 말이 오갔으면 지난 요청');

  await say(chat.conversation, '하나 더 주문해 줘');
  assert.ok(!t.calls.filter(c => c.model === `openclaw/${workerIdFor(t.owner.id)}`)[2].text.startsWith('[승인]'), '승인은 한 번만 쓰임(말로는 안 됨)');
  assert.ok(APPROVE_MS > 0);
  t.done();
});

test('말로 하는 승인: 승인 요청 바로 다음에 "승인"이라고 한 말만 서버가 승인으로 봄', async () => {
  for (const yes of ['승인', '승인.', '네 승인', '승인할게요', '승인합니다. 진행해 주세요', '응 승인해 줘', '승인했어요. 진행해 주세요.', '응', '네', '좋아요', '응 진행해', '그래 그렇게 해 줘', '네, 보내 주세요', '오케이 바로 결제해 줘']) assert.ok(saidApproval(yes), yes);
  for (const no of ['아니', '아니요', '응 근데 수량은 2개로', '좋아 근데 내일 보내', '안 해', '승인 안 해', '승인하지 마', '승인 말고 취소', '승인은 나중에 할게', '잠깐만', '이대로', '그럼 줘', '진행하지 마', '얼마야?', '']) assert.ok(!saidApproval(no), no);

  let turn = 0;
  const t = setup(async (call, t) => {
    if (call.model === `openclaw/${workerIdFor(t.owner.id)}`) return call.text.startsWith('[승인]') ? '결제 화면 앞까지 갔어요' : '주문서를 준비했어요. 이대로 진행할까요?';
    if (call.text.startsWith('[작업 결과]')) return call.text.includes('이대로 진행할까요') ? `볼펜 1개 1,000원이에요.\n\n${APPROVE_MARK}` : '끝났어요';
    turn += 1;
    t.tool('work_start').run({args: {task: `볼펜 주문 ${turn}`}, account: t.owner});
    return WORK_SAY;
  });
  const say = async (conversation, text) => {
    const chat = await t.messenger.startChat({account: t.owner, conversation, text, source: 'app'});
    await chat.run();
    await t.work.settled();
    return chat;
  };
  const workers = () => t.calls.filter(c => c.model === `openclaw/${workerIdFor(t.owner.id)}`);
  const chat = await say(null, '볼펜 주문해 줘');
  await say(chat.conversation, '응 근데 수량은 2개로 해 줘');
  assert.ok(!workers()[1].text.startsWith('[승인]'), '조건을 바꾸는 말은 승인이 아님');
  await say(chat.conversation, '네, 승인할게요');
  assert.ok(t.calls.at(-3).text.includes('[승인 확인]') || t.calls.some(c => c.text.includes('[승인 확인]') && c.text.includes('네, 승인할게요')), '하루에게 승인이 확인됐다는 사실을 알림');
  assert.ok(!t.calls.some(c => c.text.includes('[승인 확인]') && c.text.includes('수량은 2개로')), '다른 말에는 안 붙음');
  assert.ok(workers()[2].text.startsWith('[승인] <사용자>') && workers()[2].text.split('[하루가 맡긴 작업]')[0].includes('주문서를 준비했어요'), '그러라는 답 → 승인 줄 + 일꾼의 원래 보고');
  await say(chat.conversation, '승인');
  assert.ok(!workers()[3].text.startsWith('[승인]'), '승인 요청 바로 다음이 아니면(앞 글이 승인 요청이 아님) 안 됨');
  t.done();
});

test('mail link: the app password line is taken off the report by the server, used to connect, and never reaches Haru or the conversation', async () => {
  const {takeMailKeys, mailLinkHint, mentionsMailLink} = await import('../core/hunbis/work.mjs');
  assert.deepEqual(takeMailKeys('만들었어요.\n- ~메일 연결: 지메일 Me@Gmail.com abcd efgh ijkl mnop~\n끝'.replaceAll('~', String.fromCharCode(96))), {text: '만들었어요.\n\n끝', keys: [{provider: 'gmail', address: 'me@gmail.com', password: 'abcdefghijklmnop'}]});
  assert.deepEqual(takeMailKeys('메일 연결: 형식이 어긋난 줄 SECRET'), {text: '', keys: []}); // 어긋나도 줄은 남기지 않음
  assert.equal(mentionsMailLink('네이버 메일 연결해 줘'), true);
  assert.equal(mentionsMailLink('오늘 날씨 알려 줘'), false);
  assert.match(mailLinkHint('abc123'), /2단계 인증이 꺼져 있으면 켜지 말고/);
  assert.match(mailLinkHint('abc123'), /out\/abc123\/mail-link\.txt/);
  assert.match(mailLinkHint('abc123'), /다시 묻지 않고 끝까지/);

  const isWorker = (call, t) => call.model === 'openclaw/' + workerIdFor(t.owner.id);
  const t = setup(async (call, t) => {
    if (isWorker(call, t)) return 'IMAP 사용을 켜고 애플리케이션 비밀번호를 만들었어요.\n\n메일 연결: naver me@naver.com ABCD1234EFGH';
    if (call.text.startsWith('[작업 결과]')) return '네이버 메일을 연결했어요.';
    t.work.start(t.owner, '네이버 메일을 하루에 연결해 줘');
    return WORK_SAY;
  });
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '네이버 메일 연결해 줘', source: 'app'});
  await chat.run();
  await t.work.settled();
  assert.deepEqual(t.linked, [{userId: t.owner.id, provider: 'naver', address: 'me@naver.com', password: 'ABCD1234EFGH'}]);
  const worker = t.calls.find(call => isWorker(call, t));
  assert.ok(worker.text.includes('[메일 연결]')); // 메일 연결 이야기가 나온 작업에만 붙는 안내
  const report = t.calls.at(-1);
  assert.match(report.text, /\[하루 서버\] 네이버 메일 me@naver\.com 을\(를\) 하루에 연결했어요/);
  for (const call of t.calls.filter(c => c !== worker)) assert.ok(!call.text.includes('ABCD1234EFGH'), '하루에게 값이 가지 않음');
  assert.ok(!t.texts(chat.conversation.id).join('\n').includes('ABCD1234EFGH'), '대화에 값이 남지 않음');
  assert.ok(!JSON.stringify(t.notices).includes('ABCD1234EFGH'));

  // 연결에 실패하면 까닭만 전함(값은 여전히 안 감)
  const u = setup(async (call, u) => {
    if (isWorker(call, u)) return '만들었어요.\n메일 연결: gmail me@gmail.com wxyzwxyzwxyzwxyz';
    if (call.text.startsWith('[작업 결과]')) return '연결하지 못했어요.';
    u.work.start(u.owner, '지메일 앱 비밀번호 만들어서 연결해 줘');
    return WORK_SAY;
  });
  u.mailFail = '메일 서버가 로그인을 받아 주지 않았어요.';
  await (await u.messenger.startChat({account: u.owner, conversation: null, text: '지메일 연결', source: 'app'})).run();
  await u.work.settled();
  assert.match(u.calls.at(-1).text, /지메일 me@gmail\.com 연결에 실패했어요: 메일 서버가 로그인을 받아 주지 않았어요\./);
  assert.ok(!u.calls.at(-1).text.includes('wxyzwxyz'));
  t.done(); u.done();
});

test('deleting mail in a connected mailbox is not taken as background work', async () => {
  const t = setup(async () => '');
  const start = task => t.tool('work_start').run({args: {task}, account: t.owner});
  t.boxes = 1;
  assert.throws(() => start('네이버 메일에서 광고 메일을 휴지통으로 옮겨 줘'), {status: 409, message: /hunbis_mail_trash_plan/});
  assert.equal(t.work.count(t.owner.id), 0);
  t.boxes = 0; // 연결한 메일이 없으면 평소처럼 (연결부터 하는 작업일 수 있음)
  assert.throws(() => start('네이버 메일에서 광고 메일을 지워 줘'), {message: /작업을 시작할 수 없어요/}); // 메일 때문에 막힌 것이 아님(여기서는 답하는 중인 대화가 없어서)
  t.done();
});

test('mail link by file: the worker writes the app password to a file only the server reads; it is removed and never attached', async () => {
  const isWorker = (call, t) => call.model === 'openclaw/' + workerIdFor(t.owner.id);
  const t = setup(async (call, t) => {
    if (isWorker(call, t)) {
      const out = join(t.dir, 'out', call.text.match(/out[/]([0-9a-f]{12})[/]mail-link\.txt/)[1]);
      t.out = out;
      writeFileSync(join(out, 'mail-link.txt'), ['gmail me@gmail.com abcd efgh ijkl mnop', '', '메일 연결: naver me@naver.com ZXCV1234QWER'].join(String.fromCharCode(10)));
      return '두 메일의 앱 비밀번호를 만들어 파일에 적었어요.';
    }
    if (call.text.startsWith('[작업 결과]')) return '지메일과 네이버 메일을 연결했어요.';
    t.work.start(t.owner, '지메일과 네이버 메일을 하루에 연결해 줘');
    return WORK_SAY;
  });
  const chat = await t.messenger.startChat({account: t.owner, conversation: null, text: '메일 연결해 줘', source: 'app'});
  await chat.run();
  await t.work.settled();
  assert.deepEqual(t.linked.map(key => [key.provider, key.address, key.password]), [['gmail', 'me@gmail.com', 'abcdefghijklmnop'], ['naver', 'me@naver.com', 'ZXCV1234QWER']]);
  const report = t.calls.at(-1).text;
  assert.match(report, /지메일 me@gmail\.com 을\(를\) 하루에 연결했어요/);
  assert.match(report, /네이버 메일 me@naver\.com 을\(를\) 하루에 연결했어요/);
  assert.ok(!report.includes('abcdefghijklmnop') && !report.includes('ZXCV1234QWER'));
  const messages = t.messenger.store.listMessages(t.owner.id, chat.conversation.id).messages;
  assert.ok(messages.every(message => !(message.files || []).length), '파일은 첨부로 가지 않음');
  assert.ok(!existsSync(join(t.out, 'mail-link.txt')));
  t.done();
});
