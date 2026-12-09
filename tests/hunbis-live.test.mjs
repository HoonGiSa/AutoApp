import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Writable} from 'node:stream';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {createGatewayLink, createLiveRoutes, DEFAULT_VOICE, INTRO_TEXT, isIntroText, LIVE_VOICES, loadIntro, QUIET_KEEP_BYTES} from '../core/hunbis/live.mjs';
import {createMessengerRoutes} from '../core/hunbis/messenger.mjs';
import {agentIdFor} from '../core/hunbis/names.mjs';
import {isFarewell} from '../public/hunbis/voice-rules.js';
import {createDownsampler, decodePcm, IOS_LIVE_BOOST, liveLoudness, LOUD_MAX, readLiveMode, readLiveVoice} from '../public/hunbis/live.js';

// 하루 실시간 음성 대화: 게이트웨이 세션 만들기(계정별 비서·대화 세션), 소리 중계, 주고받은 말 저장, 닫기

const ENV = {OPENCLAW_GATEWAY_TOKEN: 'gw-test'};

function setup({enabled = true, failCreate = 0, intro = null} = {}) {
  const db = openDb(':memory:');
  const dir = mkdtempSync(join(tmpdir(), 'haru-live-'));
  writeFileSync(join(dir, 'maple.wav'), Buffer.from('RIFF....WAVE'));
  const accounts = createAccountStore(db);
  const owner = accounts.createAccount({email: 'owner@example.com', name: '주인', role: 'admin', features: [], provider: 'google', subject: 'g0'});
  const kid = accounts.createAccount({email: 'kid@example.com', name: '아이', role: 'member', features: [], provider: 'google', subject: 'g1'});
  const messenger = createMessengerRoutes({db, env: ENV, uploadsDir: dir, fetchImpl: async () => { throw new Error('안 부름'); }, forgetSession: () => {}});
  const calls = [];
  const handlers = new Map();
  let created = 0;
  let resets = 0;
  let failures = failCreate;
  const link = {
    enabled,
    async request(method, params) {
      calls.push({method, params});
      if (method === 'talk.session.create') {
        if (failures-- > 0) throw new Error('closed');
        return {sessionId: `relay-${++created}`};
      }
      return {ok: true};
    },
    reset() { resets += 1; },
    listen: (id, handler) => handlers.set(id, handler),
    unlisten: id => handlers.delete(id),
  };
  const logs = [];
  const log = {info: line => logs.push(line), error: line => logs.push(line)};
  const live = createLiveRoutes({env: ENV, messenger, link, samplesDir: dir, log, intro, introStepMs: 1, introWaitMs: 300});
  const route = (method, path) => live.routes.find(r => r.method === method && r.path === path);
  const call = (method, path, input) => route(method, path).handle({url: new URL(`http://x${path}`), ...input});
  // 화면이 이벤트를 받는 연결 흉내
  function openEvents(account, session) {
    const lines = [];
    const res = new Writable({write(chunk, _enc, next) { lines.push(...String(chunk).split('\n').filter(Boolean).map(l => JSON.parse(l))); next(); }});
    res.writeHead = (status, headers) => { res.status = status; res.headers = headers; };
    const req = new EventEmitter();
    route('GET', '/api/hunbis/live/events').handle({url: new URL(`http://x/?s=${session}`), req, res, account});
    return {lines, req, res};
  }
  return {db, live, link, calls, handlers, logs, owner, kid, messenger, call, route, openEvents, resets: () => resets, done: () => { live.closeAll(); rmSync(dir, {recursive: true, force: true}); }};
}

const LOUD = Buffer.from(Int16Array.from([0, 9000, -9000, 300]).buffer).toString('base64');
const transcript = (role, text, final = true) => ({type: 'transcript', role, text, final});

test('목소리 목록: 쓸 수 있는지와 들어 볼 수 있는 목소리를 알려 줌', async () => {
  const s = setup();
  const info = await s.call('GET', '/api/hunbis/live/voices', {account: s.owner});
  assert.equal(info.available, true);
  assert.equal(info.defaultVoice, DEFAULT_VOICE);
  assert.deepEqual(info.voices.map(v => v.id), LIVE_VOICES.map(v => v.id));
  assert.deepEqual(info.voices.filter(v => v.sample).map(v => v.id), ['maple']);
  s.done();
});

test('들어 보기: 목록에 있는 목소리의 소리 파일만 보냄', async () => {
  const s = setup();
  const sample = s.route('GET', '/api/hunbis/live/sample');
  const chunks = [];
  const res = new Writable({write(chunk, _enc, next) { chunks.push(chunk); next(); }});
  res.writeHead = (status, headers) => { res.status = status; res.headers = headers; };
  await sample.handle({url: new URL('http://x/?voice=maple'), res, account: s.owner});
  assert.equal(res.status, 200);
  assert.equal(res.headers['Content-Type'], 'audio/wav');
  assert.equal(Buffer.concat(chunks).toString(), 'RIFF....WAVE');
  await assert.rejects(sample.handle({url: new URL('http://x/?voice=sol'), res, account: s.owner}), {status: 404});
  await assert.rejects(sample.handle({url: new URL('http://x/?voice=../haru'), res, account: s.owner}), {status: 404});
  s.done();
});

test('시작: 그 계정의 비서와 새 대화의 세션으로 게이트웨이 세션을 만듦', async () => {
  const s = setup();
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {voice: 'sol'}, account: s.owner});
  assert.match(started.session, /^[0-9a-f]{32}$/);
  assert.equal(started.voice, 'sol');
  const conversation = s.messenger.store.getConversation(s.owner.id, started.conversation);
  const create = s.calls.find(c => c.method === 'talk.session.create');
  assert.deepEqual(create.params, {
    mode: 'realtime', transport: 'gateway-relay', brain: 'agent-consult', voice: 'sol', language: 'ko',
    sessionKey: `agent:${agentIdFor(s.owner.id)}:openresponses-user:${conversation.session}`,
  });
  // 목록에 없는 목소리는 기본으로
  const again = await s.call('POST', '/api/hunbis/live/start', {body: {voice: 'robot'}, account: s.kid});
  assert.equal(again.voice, DEFAULT_VOICE);
  s.done();
});

test('시작: 보던 대화에 이어 갈 수 있고, 남의 대화 id는 새 대화가 됨', async () => {
  const s = setup();
  const mine = s.messenger.store.createConversation({userId: s.owner.id, title: '날씨'});
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {conversation: mine.id}, account: s.owner});
  assert.equal(started.conversation, mine.id);
  const other = await s.call('POST', '/api/hunbis/live/start', {body: {conversation: mine.id}, account: s.kid});
  assert.notEqual(other.conversation, mine.id);
  s.done();
});

test('주고받은 말은 대화 기록에 남고, 소리·글은 화면으로 흘러감', async () => {
  const s = setup();
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const relay = s.handlers.get('relay-1');
  relay({type: 'ready'}); // 화면이 붙기 전에 온 것은 모아 둠
  const {lines} = s.openEvents(s.owner, started.session);
  relay({type: 'inputAudio', byteLength: 4800});
  relay(transcript('user', '내일', false));
  relay({type: 'audio', audioBase64: 'AAAA'}); // 말하기 전의 무음은 안 보냄
  relay({type: 'audio', audioBase64: LOUD});
  relay(transcript('user', '내일 날씨 알려 줘'));
  relay(transcript('assistant', '내일은 맑고 8도예요.'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(lines, [
    {t: 'ready'},
    {t: 'a', d: LOUD},
    {t: 'user', text: '내일 날씨 알려 줘'},
    {t: 'reply', text: '내일은 맑고 8도예요.'},
  ]);
  const {messages} = s.messenger.store.listMessages(s.owner.id, started.conversation);
  assert.deepEqual(messages.map(m => [m.role, m.text, m.status]), [['user', '내일 날씨 알려 줘', 'done'], ['assistant', '내일은 맑고 8도예요.', 'done']]);
  assert.equal(s.messenger.store.getConversation(s.owner.id, started.conversation).title, '내일 날씨 알려 줘');
  assert.ok(!s.logs.some(line => line.includes('날씨')), '말한 내용은 로그에 남기지 않음');
  s.done();
});

test('하루가 말하지 않는 동안의 무음은 화면에 보내지 않음 (말 사이 짧은 쉼은 보냄)', async () => {
  const s = setup();
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const {lines} = s.openEvents(s.owner, started.session);
  const relay = s.handlers.get('relay-1');
  const quiet = Buffer.alloc(QUIET_KEEP_BYTES / 2).toString('base64'); // 0.25초 무음
  relay({type: 'audio', audioBase64: quiet});
  relay({type: 'audio', audioBase64: LOUD});
  for (let i = 0; i < 5; i++) relay({type: 'audio', audioBase64: quiet});
  relay({type: 'audio', audioBase64: LOUD});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(lines.map(l => (l.d === LOUD ? '말' : '쉼')), ['말', '쉼', '쉼', '말']);
  s.done();
});

test('끝내는 말을 하면 하루의 다음 대답에 end가 붙음', async () => {
  const s = setup();
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const {lines} = s.openEvents(s.owner, started.session);
  const relay = s.handlers.get('relay-1');
  relay(transcript('user', '그래 고마워'));
  relay(transcript('assistant', '네, 필요하면 또 불러 주세요.'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(lines.at(-1), {t: 'reply', text: '네, 필요하면 또 불러 주세요.', end: true});
  s.done();
});

test('소리 보내기: 게이트웨이로 그대로 넘기고, 남의 세션에는 못 보냄', async () => {
  const s = setup();
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const audio = Buffer.from([1, 0, 2, 0, 3]); // 홀수 바이트는 잘라 냄
  const req = {async *[Symbol.asyncIterator]() { yield audio; }};
  const url = new URL(`http://x/?s=${started.session}`);
  // 게이트웨이가 준비되기 전에 온 소리는 모아 뒀다가 준비되면 보냄
  const early = {async *[Symbol.asyncIterator]() { yield Buffer.from([9, 0]); }};
  assert.deepEqual(await s.route('POST', '/api/hunbis/live/audio').handle({url, req: early, account: s.owner}), {ok: true});
  assert.ok(!s.calls.some(c => c.method === 'talk.session.appendAudio'));
  s.handlers.get('relay-1')({type: 'ready'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(s.calls.at(-1), {method: 'talk.session.appendAudio', params: {sessionId: 'relay-1', audioBase64: Buffer.from([9, 0]).toString('base64')}});
  assert.deepEqual(await s.route('POST', '/api/hunbis/live/audio').handle({url, req, account: s.owner}), {ok: true});
  assert.deepEqual(s.calls.at(-1), {method: 'talk.session.appendAudio', params: {sessionId: 'relay-1', audioBase64: audio.subarray(0, 4).toString('base64')}});
  await assert.rejects(s.route('POST', '/api/hunbis/live/audio').handle({url, req, account: s.kid}), {status: 404});
  await assert.rejects(s.call('POST', '/api/hunbis/live/interrupt', {body: {session: started.session}, account: s.kid}), {status: 404});
  await s.call('POST', '/api/hunbis/live/interrupt', {body: {session: started.session}, account: s.owner});
  assert.deepEqual(s.calls.at(-1), {method: 'talk.session.cancelOutput', params: {sessionId: 'relay-1'}});
  s.done();
});

test('끝내기: 게이트웨이 세션을 닫고, 한마디도 없던 새 대화는 지움', async () => {
  const s = setup();
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const {lines} = s.openEvents(s.owner, started.session);
  await s.call('POST', '/api/hunbis/live/stop', {body: {session: started.session}, account: s.kid}); // 남이 끝낼 수 없음
  assert.equal(s.live.sessions.size, 1);
  await s.call('POST', '/api/hunbis/live/stop', {body: {session: started.session}, account: s.owner});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.live.sessions.size, 0);
  assert.deepEqual(s.calls.at(-1), {method: 'talk.session.close', params: {sessionId: 'relay-1'}});
  assert.equal(s.messenger.store.getConversation(s.owner.id, started.conversation), null);
  assert.deepEqual(lines.at(-1), {t: 'closed', reason: 'stop'});
  s.done();
});

test('화면 연결이 끊기면 음성 대화를 끝내고, 말이 있던 대화는 남김', async () => {
  const s = setup();
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const {req} = s.openEvents(s.owner, started.session);
  s.handlers.get('relay-1')(transcript('user', '안녕'));
  req.emit('close');
  assert.equal(s.live.sessions.size, 0);
  assert.equal(s.messenger.store.listMessages(s.owner.id, started.conversation).messages.length, 1);
  s.done();
});

test('한 계정에 음성 대화는 하나: 다시 시작하면 앞의 것을 닫음', async () => {
  const s = setup();
  const first = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const second = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  assert.notEqual(first.session, second.session);
  assert.deepEqual([...s.live.sessions.keys()], [second.session]);
  assert.ok(s.calls.some(c => c.method === 'talk.session.close' && c.params.sessionId === 'relay-1'));
  s.done();
});

test('게이트웨이 쪽이 닫으면 화면에 알리고 정리함', async () => {
  const s = setup();
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const {lines} = s.openEvents(s.owner, started.session);
  s.handlers.get('relay-1')({type: 'close', reason: 'error'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(lines.at(-1), {t: 'closed', reason: 'gateway'});
  assert.equal(s.live.sessions.size, 0);
  s.done();
});

test('세션 만들기가 한 번 실패하면 새로 연결해 다시 해 보고, 그래도 안 되면 503', async () => {
  const once = setup({failCreate: 1});
  const started = await once.call('POST', '/api/hunbis/live/start', {body: {}, account: once.owner});
  assert.ok(started.session);
  assert.equal(once.resets(), 1);
  once.done();

  const twice = setup({failCreate: 2});
  await assert.rejects(twice.call('POST', '/api/hunbis/live/start', {body: {}, account: twice.owner}), {status: 503});
  assert.equal(twice.messenger.store.listConversations(twice.owner.id).length, 0, '빈 대화를 남기지 않음');
  twice.done();
});

test('오픈클로가 없는 서버: 쓸 수 없다고 알리고 시작은 503', async () => {
  const s = setup({enabled: false});
  assert.equal((await s.call('GET', '/api/hunbis/live/voices', {account: s.owner})).available, false);
  await assert.rejects(s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner}), {status: 503});
  assert.equal(createGatewayLink({env: {HARU_LIVE_VOICE: '0'}, load: async () => ({})}).enabled, false);
  assert.equal(createGatewayLink({env: {APPDATA: join(tmpdir(), 'no-openclaw-here')}}).enabled, false);
  s.done();
});

test('모든 경로는 하루 권한이 필요함', () => {
  const s = setup();
  for (const route of s.live.routes) assert.equal(route.access, 'feature:hunbis', route.path);
  s.done();
});

test('화면 쪽: 마이크 소리를 24kHz 16비트로 낮추고, 받은 소리를 풀어 냄', () => {
  const down = createDownsampler(48000);
  const out = down(new Float32Array([1, 1, -1, -1, 0.5, 0.5, 0]));
  assert.deepEqual([...out], [32767, -32768, 16383]);
  assert.deepEqual([...down(new Float32Array([1]))], [16383], '남은 반쪽은 다음 조각과 합침');
  assert.equal(createDownsampler(24000)(new Float32Array(240)).length, 240);
  assert.equal(createDownsampler(44100)(new Float32Array(44100)).length, 24000);
  const pcm = Buffer.alloc(6);
  pcm.writeInt16LE(16384, 0);
  pcm.writeInt16LE(-32768, 2);
  assert.deepEqual([...decodePcm(pcm.toString('base64'))], [0.5, -1, 0]);
});

test('화면 쪽: 고른 목소리와 켜고 끄기는 이 기기에 저장한 값', () => {
  const info = {voices: [{id: 'maple'}, {id: 'sol'}], defaultVoice: 'maple'};
  const storage = values => ({getItem: key => values[key] ?? null});
  assert.equal(readLiveVoice(info, storage({})), 'maple');
  assert.equal(readLiveVoice(info, storage({'haru-hunbis-prefs-v1': '{"liveVoice":"sol"}'})), 'sol');
  assert.equal(readLiveVoice(info, storage({'haru-hunbis-prefs-v1': '{"liveVoice":"gone"}'})), 'maple');
  assert.equal(readLiveMode(storage({})), false, '기본은 꺼짐');
  assert.equal(readLiveMode(storage({'haru-hunbis-prefs-v1': '{"liveMode":true}'})), true);
  assert.equal(readLiveMode(storage({'haru-hunbis-prefs-v1': '{"liveMode":false}'})), false);
});

test('하루가 작별 인사로 답하면 끝: 사용자의 끝인사가 목록에 없어도 화면에 끝 표시를 보냄', async () => {
  const s = setup();
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const relay = s.handlers.get('relay-1');
  relay({type: 'ready'});
  const {lines} = s.openEvents(s.owner, started.session);
  relay(transcript('user', '나스닥 선물 어때'));
  relay(transcript('assistant', '전일보다 조금 내렸습니다.'));
  relay(transcript('user', '내일 출근하는 루트 좀 알려줄래'));
  relay(transcript('assistant', '출발지랑 도착지, 아니면 근처 역이나 정류장 이름만 알려주시면 정중하게 안내해드릴게요. 고생하셨습니다.')); // 긴 답 끝에 버릇처럼 붙인 말은 끝이 아님
  relay(transcript('user', '이제 자러 갈게'));
  relay(transcript('assistant', '네, 말씀 고맙습니다.'));
  relay(transcript('assistant', '편안한 밤 되세요.'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(lines.filter(l => l.t === 'reply').map(l => Boolean(l.end)), [false, false, false, true]);
  s.done();
});

test('작별 인사 알아보기: 대답의 끝부분만 보고, 되묻는 말은 아님', () => {
  for (const text of ['네, 고생하셨습니다.', '고생 많으셨습니다!', '편안한 저녁 되세요.', '네, 말씀 고맙습니다. 좋은 하루 보내세요!', '안녕히 주무세요', '푹 쉬세요.', '네, 다음에 또 불러 주세요.', '필요하시면 언제든 다시 불러 주세요.', '남은 저녁 시간도 편안하게 보내세요.',
    '응, 들었어, 편히 쉬어.', '네, 다음에 또 말씀 나눠요.', '네, 언제든지 불러 주세요. 기다리겠습니다.']) { // 뒤 셋은 실제 대화에서 나온 답
    assert.equal(isFarewell(text), true, text);
  }
  for (const text of ['', '네, 하루입니다.', '내일은 맑고 8도예요.', '좋은 하루 보내세요, 라고 보내면 어떨까요?', '인사말은 "좋은 하루 보내세요."가 무난합니다. 다른 문구도 볼까요?', '더 궁금한 게 있으면 언제든 말씀해 주세요.', '좋은 하루 보내세요라는 말은 흔한 인사입니다.', '안녕히 계세요. 이렇게 세 가지가 있습니다. 하나 더 알려 드리면 이렇습니다.']) {
    assert.equal(isFarewell(text), false, text);
  }
});

// 먼저 들려주는 부탁 말: 음성 모델이 설정의 지시는 안 따르고 말로 한 부탁만 따라서, 서버가 "이름은 하루, 존댓말로"를 소리로 먼저 보냄
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const micPost = (s, account, session) => s.call('POST', '/api/hunbis/live/audio', {url: new URL(`http://x/?s=${session}`), req: {async* [Symbol.asyncIterator]() { yield Buffer.alloc(480, 1); }}, account});

test('부탁 말: 연결되면 서버가 먼저 들려주고, 하루가 답하기 시작하면 듣기 시작. 그 말과 답은 안 남김', async () => {
  const intro = Buffer.alloc(5760 * 2 + 100, 7);
  const s = setup({intro});
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const relay = s.handlers.get('relay-1');
  const {lines} = s.openEvents(s.owner, started.session);
  await micPost(s, s.owner, started.session); // 연결 전에 온 마이크 소리
  relay({type: 'ready'});
  await micPost(s, s.owner, started.session); // 부탁 말을 보내는 동안의 마이크 소리는 버림
  relay({type: 'audio', audioBase64: LOUD});
  const appended = () => s.calls.filter(c => c.method === 'talk.session.appendAudio').length;
  for (let i = 0; i < 100 && appended() < 3; i++) await sleep(5); // 부탁 말 세 조각이 다 갈 때까지
  await sleep(60); // 마지막 조각 뒤 '답 기다리는 중'으로 바뀔 시간 (기다림 한도 300ms보다 짧게)
  const sent = s.calls.filter(c => c.method === 'talk.session.appendAudio').map(c => Buffer.from(c.params.audioBase64, 'base64'));
  assert.deepEqual(Buffer.concat(sent), intro, '부탁 말만, 순서대로');
  assert.deepEqual(lines, [], '아직 준비 신호도 소리도 안 보냄');
  relay(transcript('user', '너 이름은 하루이고 앞으로 나한테 존댓말만 해'));
  relay({type: 'audio', audioBase64: LOUD}); // 하루가 답하기 시작
  relay(transcript('assistant', '네, 알겠습니다.'));
  await micPost(s, s.owner, started.session); // 이제부터 마이크 소리가 감
  relay(transcript('user', '너 이름이 뭐야'));
  relay(transcript('assistant', '하루입니다.'));
  await sleep(5);
  assert.deepEqual(lines, [{t: 'ready'}, {t: 'a', d: LOUD}, {t: 'user', text: '너 이름이 뭐야'}, {t: 'reply', text: '하루입니다.'}]);
  assert.equal(s.calls.filter(c => c.method === 'talk.session.appendAudio').length, sent.length + 1);
  const {messages} = s.messenger.store.listMessages(s.owner.id, started.conversation);
  assert.deepEqual(messages.map(m => m.text), ['너 이름이 뭐야', '하루입니다.']);
  assert.equal(s.messenger.store.getConversation(s.owner.id, started.conversation).title, '너 이름이 뭐야');
  s.done();
});

test('부탁 말: 하루가 답이 없어도 조금 기다렸다 시작하고, 부탁만 하고 끝난 새 대화는 지움', async () => {
  const s = setup({intro: Buffer.alloc(200, 7)});
  const started = await s.call('POST', '/api/hunbis/live/start', {body: {}, account: s.owner});
  const relay = s.handlers.get('relay-1');
  const {lines} = s.openEvents(s.owner, started.session);
  relay({type: 'ready'});
  for (let i = 0; i < 200 && !lines.length; i++) await sleep(10);
  assert.deepEqual(lines, [{t: 'ready'}]);
  relay(transcript('user', '. 앞으로 항상 존댓말로만'));
  relay(transcript('assistant', '네.'));
  await s.call('POST', '/api/hunbis/live/stop', {body: {session: started.session}, account: s.owner});
  assert.equal(s.messenger.store.getConversation(s.owner.id, started.conversation), null);
  s.done();
});

test('부탁 말: 받아쓴 글이 부탁 말인지 알아보고, 소리 파일은 끌 수 있음', () => {
  assert.equal(isIntroText(INTRO_TEXT), true);
  assert.equal(isIntroText('너 이름은 하루 이고'), true, '나뉘어 받아써져도');
  assert.equal(isIntroText('항상 존댓말로 대답해 줘'), true);
  assert.equal(isIntroText('내일 날씨 알려 줘'), false);
  assert.equal(isIntroText('네'), false);
  assert.equal(isIntroText('하루'), false, '짧은 말은 사용자의 진짜 말일 수 있음');
  assert.equal(isIntroText('마무리 멘트를 들으면 고생하셨습니다 말하고'), true);
  assert.equal(isIntroText('이거 이해했으면 네 하루입니다 라고만 말해'), true);
  const pcm = loadIntro({});
  assert.ok(pcm.length > 24000 * 2 && pcm.length < 24000 * 2 * 10, '1~10초 분량');
  assert.equal(pcm.length % 2, 0);
  assert.equal(loadIntro({HARU_LIVE_INTRO: '0'}), null);
  assert.equal(loadIntro({}, 'Z:/none.wav'), null);
});

test('실시간 대화 소리 크기: 아이폰만 기본으로 더 키우고, 설정 값과 곱하되 한도를 넘지 않음', () => {
  assert.equal(liveLoudness(1, false), 1, '안드로이드·컴퓨터는 그대로');
  assert.equal(liveLoudness(2.6, false), 2.6);
  assert.equal(liveLoudness(1, true), IOS_LIVE_BOOST);
  assert.equal(liveLoudness(1.7, true), 1.7 * IOS_LIVE_BOOST);
  assert.equal(liveLoudness(4, true), LOUD_MAX);
  assert.equal(liveLoudness(undefined, true), IOS_LIVE_BOOST);
});
