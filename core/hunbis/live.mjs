import {randomBytes} from 'node:crypto';
import {createReadStream, existsSync, readFileSync} from 'node:fs';
import {stat} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';
import {titleFrom} from '../messenger-store.mjs';
import {isEndWord, isFarewell} from '../../public/hunbis/voice-rules.js';
import {gatewaySettings, sessionKeyFor} from './gateway.mjs';
import {agentIdFor} from './names.mjs';

// 하루 실시간 음성 대화: 하루 앱 화면 ⇄ 하루 서버 ⇄ 오픈클로 게이트웨이(실시간 음성 모델).
// 받아쓰기 → 글로 묻기 → 읽기를 차례로 하는 기존 음성 대화와 달리, 소리를 그대로 주고받아 바로 대답하고 말하는 중에 끼어들 수 있음.
// 화면은 게이트웨이에 직접 붙지 않음(게이트웨이 토큰을 폰에 주지 않으려고). 하루 서버가 게이트웨이에 한 번 연결해 두고 계정별 세션을 중계함.
//   GET  /api/hunbis/live/voices            → {available, voices: [{id, name, sample}], defaultVoice}
//   GET  /api/hunbis/live/sample?voice=<id> → 그 목소리 들어 보기(WAV, data/voice-samples/<id>.wav)
//   POST /api/hunbis/live/start {voice, conversation?} → {session, conversation}
//   POST /api/hunbis/live/audio?s=<session> (본문: 16비트 PCM 24kHz 모노) → {ok}
//   GET  /api/hunbis/live/events?s=<session> → 한 줄에 하나씩(NDJSON): {t:'ready'} {t:'a', d:<소리 base64>} {t:'user', text} {t:'reply', text, end?}
//                                              {t:'clear'}(틀던 소리 버리기) {t:'closed', reason}
//   POST /api/hunbis/live/interrupt {session} → 하루가 말하는 것을 멈춤(끼어들기)
//   POST /api/hunbis/live/stop {session}
// 도구가 필요한 질문은 실시간 모델이 그 계정의 하루 비서(hunbis-<표시>)에게 맡김(brain agent-consult) → 권한·도구는 글 대화와 같음.
// 맡긴 내용은 그 하루 대화의 오픈클로 세션에 쌓여서, 나중에 글로 이어 물어도 기억함. 주고받은 말은 하루 대화 기록에 글로 저장.
// 말투·이름('하루', 한국어, 짧게)은 오픈클로 설정 talk.realtime.instructions(하루 동기화가 유지)에서 정해짐 — 세션마다 따로 줄 수 없음.
export const LIVE_VOICES = [
  {id: 'maple', name: '메이플'},
  {id: 'juniper', name: '주니퍼'},
  {id: 'breeze', name: '브리즈'},
  {id: 'vale', name: '베일'},
  {id: 'sol', name: '솔'},
  {id: 'ember', name: '엠버'},
  {id: 'cove', name: '코브'},
  {id: 'spruce', name: '스프루스'},
  {id: 'arbor', name: '아버'},
];
export const DEFAULT_VOICE = 'maple';
export const AUDIO_MAX = 256 * 1024; // 한 번에 받는 소리 (24kHz 16비트 = 1초에 48KB)
export const IDLE_MS = 90_000; // 화면이 소리를 이만큼 안 보내면 끊긴 것으로 보고 닫음
export const SESSION_MAX_MS = 30 * 60_000; // 한 번의 음성 대화 최대 길이
export const SESSIONS_MAX = 4; // 동시에 열 수 있는 음성 대화 (가족 수)
// 게이트웨이는 하루가 말하지 않을 때도 무음 소리를 계속 보냄 → 무음이 이만큼 이어지면 그 뒤 무음은 화면에 안 보냄
// (말 사이의 짧은 쉼은 그대로 두고, 화면은 소리가 끊기면 '듣는 중'으로 돌아감)
export const QUIET_PEAK = 200; // 16비트 값 기준, 이보다 작으면 무음
export const QUIET_KEEP_BYTES = 24000 * 2 * 0.5;
export function isQuiet(pcm) {
  for (let i = 0; i + 1 < pcm.length; i += 2) if (Math.abs(pcm.readInt16LE(i)) >= QUIET_PEAK) return false;
  return true;
}
export const EARLY_MAX = 24000 * 2 * 8; // 게이트웨이가 준비되기 전에 한 말을 모아 두는 양 (8초)
const BUFFER_MAX = 400; // 화면이 받기 전에 쌓아 두는 줄 수
const CONNECT_TIMEOUT_MS = 8000;
const LIVE_TITLE = '음성 대화';

const sdkPath = env => env.OPENCLAW_SDK || join(env.APPDATA || '', 'npm', 'node_modules', 'openclaw', 'dist', 'plugin-sdk', 'gateway-runtime.js');

// 게이트웨이 연결 하나를 열어 두고 같이 씀 (처음 쓸 때 연결). 오픈클로가 없는 컴퓨터에서는 enabled = false.
// 이벤트는 세션 id별로 나눠 줌. 토큰은 로그·오류에 담지 않음.
export function createGatewayLink({env = process.env, settings = gatewaySettings(env), load, log = console} = {}) {
  const path = sdkPath(env);
  const enabled = env.HARU_LIVE_VOICE !== '0' && (Boolean(load) || existsSync(path));
  const listeners = new Map(); // 게이트웨이 세션 id → 이벤트 받는 함수
  let opening = null;
  let client = null;

  function open() {
    if (opening) return opening;
    opening = (async () => {
      const sdk = load ? await load() : await import(pathToFileURL(path).href);
      const token = settings.token();
      if (!token) throw new Error('gateway token missing');
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('gateway connect timeout')), CONNECT_TIMEOUT_MS);
        const next = new sdk.GatewayClient({
          url: settings.url.replace(/^http/, 'ws'), token, clientName: 'cli', mode: 'cli',
          onEvent: event => {
            if (event?.event !== 'talk.event') return;
            listeners.get(event.payload?.relaySessionId)?.(event.payload);
          },
          onHelloOk: () => { clearTimeout(timer); client = next; resolve(next); },
          onConnectError: error => { clearTimeout(timer); reject(new Error(`gateway connect failed: ${String(error?.message ?? error).slice(0, 80)}`)); },
        });
        next.start();
      });
    })();
    opening.catch(() => reset());
    return opening;
  }

  function reset() {
    try { client?.stop(); } catch { /* 이미 끊김 */ }
    client = null;
    opening = null;
  }

  async function request(method, params) {
    const active = await open();
    return active.request(method, params);
  }

  return {
    enabled,
    request,
    warm() { open().catch(() => {}); },
    reset,
    listen: (id, handler) => listeners.set(id, handler),
    unlisten: id => listeners.delete(id),
    close() { log.info?.('실시간 음성: 게이트웨이 연결 닫음'); reset(); },
  };
}

const newSessionId = () => randomBytes(16).toString('hex');

// 먼저 들려주는 부탁 말 (2026-12-09): 음성 모델은 설정의 지시(talk.realtime.instructions)를 안 따르지만 사용자가 말로 한 부탁은 따름.
// 그래서 대화가 연결되면 서버가 이 말을 사용자 대신 소리로 먼저 보냄 → 잡담도 '하루'라는 이름과 존댓말로 답함(확인함).
// 하루가 "네, 하루입니다"라고 답하는 소리는 그대로 들려줌(시작 인사 겸 '이제 말해도 됨' 신호). 이 말과 그 답은 대화 기록·화면에 안 남김.
// 대가: 듣기 시작이 10초쯤 늦어짐(부탁 말 5.9초 + 답). 소리 파일은 윈도우 한국어 음성으로 만든 live-intro.wav(24kHz 16비트 모노).
// 끝내기도 이 말로: 모델이 끝인사라고 판단하면 "고생하셨습니다"라고 답함 → isFarewell이 알아보고 끝냄(목록에 없는 끝인사도 끝남, 실제 대화 3번 확인).
// 끄려면 HARU_LIVE_INTRO=0. 말을 바꾸면 INTRO_TEXT도 같이 바꿀 것(받아쓴 글이 이 말인지 알아보는 데 씀).
export const INTRO_TEXT = '너 이름은 하루이고, 앞으로 나한테 존댓말만 해. 마무리 멘트를 들으면 "고생하셨습니다" 말하고 이거 이해했으면 "네, 하루입니다."라고만 말해.';
const FAREWELL_MAX = 40; // 이보다 긴 답은 작별 인사로 끝나도 대화를 끝내지 않음
const INTRO_STEP = 5760; // 0.12초
const INTRO_STEP_MS = 120;
const INTRO_WAIT_MS = 7000; // 부탁 말을 다 보낸 뒤 하루의 답을 기다리는 시간, 넘으면 그냥 시작
const letters = text => String(text || '').replace(/[^0-9A-Za-z가-힣]/g, '');
const INTRO_LETTERS = letters(INTRO_TEXT);
export function isIntroText(text) {
  const said = letters(text);
  return said.includes('존댓말') || (said.length >= 5 && INTRO_LETTERS.includes(said)); // 짧은 말('하루')은 사용자의 진짜 말일 수 있음
}
export function loadIntro(env = process.env, file = join(fileURLToPath(new URL('.', import.meta.url)), 'live-intro.wav')) {
  if (env.HARU_LIVE_INTRO === '0') return null;
  try {
    const wav = readFileSync(file);
    const at = wav.indexOf('data');
    return at > 0 ? wav.subarray(at + 8, at + 8 + ((wav.length - at - 8) & ~1)) : null;
  } catch {
    return null;
  }
}

export function createLiveRoutes({env = process.env, messenger, link = createGatewayLink({env}), samplesDir = env.HARU_VOICE_SAMPLES || join('data', 'voice-samples'), intro = loadIntro(env), introStepMs = INTRO_STEP_MS, introWaitMs = INTRO_WAIT_MS, now = Date.now, log = console, idleMs = IDLE_MS, maxMs = SESSION_MAX_MS, sessionName = conversation => conversation.session}) {
  const access = `feature:${HUNBIS}`;
  const store = messenger.store;
  const sessions = new Map(); // 화면에 준 세션 id → 세션
  const voiceIds = new Set(LIVE_VOICES.map(v => v.id));
  const samplePath = id => join(samplesDir, `${id}.wav`);
  const info = (...args) => (log.info ?? log.log).call(log, ...args);

  function emit(session, line) {
    const text = JSON.stringify(line) + '\n';
    if (session.stream && !session.stream.destroyed && !session.stream.writableEnded) session.stream.write(text);
    else if (line.t !== 'a' && session.buffer.length < BUFFER_MAX) session.buffer.push(text); // 화면이 아직 안 붙었으면 소리는 버리고 글·상태만 둠
  }

  // 게이트웨이 이벤트 → 화면에 보낼 줄 + 대화 기록
  function onGatewayEvent(session, payload) {
    if (session.closed) return;
    const type = payload?.type;
    if (type === 'audio' && payload.audioBase64) {
      const pcm = Buffer.from(payload.audioBase64, 'base64');
      if (session.intro === 'sending') return;
      if (session.intro === 'waiting') {
        if (isQuiet(pcm)) return;
        endIntro(session); // 하루가 부탁에 답하기 시작 → 이 소리부터 들려주고 듣기 시작
      }
      if (isQuiet(pcm)) {
        session.quietBytes += pcm.length;
        if (session.quietBytes > QUIET_KEEP_BYTES) return;
      } else session.quietBytes = 0;
      emit(session, {t: 'a', d: payload.audioBase64});
      return;
    }
    if (type === 'inputAudio') return;
    if (type === 'ready') {
      // 준비되기 전에 온 소리는 게이트웨이가 버림 → 모아 둔 것을 지금 보냄 (연결하는 동안 한 말이 잘리지 않게)
      session.ready = true;
      if (intro?.length) { session.early.length = 0; sendIntro(session); return; } // 부탁 말이 끝날 때까지 화면은 '연결 중'
      for (const audio of session.early.splice(0)) append(session, audio);
      emit(session, {t: 'ready'});
      return;
    }
    if (type === 'transcript') {
      if (!payload.final) return;
      const text = String(payload.text || '').trim();
      if (!text) return;
      // 부탁 말과 그 답은 남기지 않음: 사용자가 진짜로 말하기 전의 글은 버림
      if (session.introduced && !session.spoke) {
        if (payload.role !== 'user' || isIntroText(text)) return;
        session.spoke = true;
      }
      if (payload.role === 'user') {
        saveMessage(session, 'user', text);
        if (isEndWord(text)) session.ending = true; // 끝내는 말: 하루의 다음 대답까지 듣고 닫음
        emit(session, {t: 'user', text});
      } else {
        saveMessage(session, 'assistant', text);
        // 하루가 작별 인사로 답함 = 끝이라고 판단한 것 (사용자 말이 끝내는 말 목록에 없어도). 짧은 답일 때만:
        // 모델이 긴 답(되묻는 말) 끝에 "고생하셨습니다"를 버릇처럼 붙여 대화가 끊긴 적이 있음(2026-12-09) — 진짜 끝인사 답은 모두 한두 마디였음
        if (text.length <= FAREWELL_MAX && isFarewell(text)) session.ending = true;
        emit(session, {t: 'reply', text, end: session.ending || undefined});
      }
      return;
    }
    if (type === 'clear') { if (!session.intro) emit(session, {t: 'clear'}); return; }
    if (type === 'close') { finish(session, payload.reason === 'completed' ? 'done' : 'gateway'); return; }
    if (type === 'error') { finish(session, 'error'); return; }
    // 그 밖의 종류(도구 맡기기 진행 등)는 화면에 안 보냄. 처음 보는 종류는 이름만 한 번 남김(내용은 안 남김)
    if (typeof type === 'string' && !seenTypes.has(type)) { seenTypes.add(type); info(`실시간 음성: 처리하지 않는 이벤트 종류 ${type.slice(0, 40)}`); }
  }
  const seenTypes = new Set();

  // 소리를 게이트웨이로 (보낸 순서대로 닿도록 한 줄로 이어 보냄). 실패하면 음성 대화를 닫음
  function append(session, audio) {
    session.chain = session.chain
      .then(() => (session.closed ? null : link.request('talk.session.appendAudio', {sessionId: session.relayId, audioBase64: audio.toString('base64')})))
      .catch(() => finish(session, 'gateway'));
    return session.chain;
  }

  // 부탁 말을 실제 말하는 속도로 보냄(빨리 보내면 말이 끊긴 것으로 들음). 보내는 동안 폰 마이크 소리는 버림
  function sendIntro(session) {
    session.intro = 'sending';
    session.introduced = true;
    let at = 0;
    const step = () => {
      if (session.closed) return;
      if (at >= intro.length) {
        session.intro = 'waiting';
        session.introTimer = setTimeout(() => endIntro(session), introWaitMs);
        session.introTimer.unref?.();
        return;
      }
      append(session, intro.subarray(at, at + INTRO_STEP));
      at += INTRO_STEP;
      session.introTimer = setTimeout(step, introStepMs);
      session.introTimer.unref?.();
    };
    step();
  }
  function endIntro(session) {
    if (!session.intro) return;
    clearTimeout(session.introTimer);
    session.intro = null;
    emit(session, {t: 'ready'});
  }

  function saveMessage(session, role, text) {
    try {
      store.addMessage({userId: session.userId, conversationId: session.conversation.id, role, text, now: Math.max(now(), session.lastSavedAt + 1)});
      session.lastSavedAt = Math.max(now(), session.lastSavedAt + 1);
      session.saved += 1;
      // 새로 만든 대화의 제목은 첫 말에서 (글 대화와 같게)
      if (session.fresh && role === 'user' && !session.titled) {
        session.titled = true;
        store.renameConversation(session.userId, session.conversation.id, titleFrom(text));
      }
    } catch (error) {
      log.error(`실시간 음성: 대화 기록 저장 실패 (${error.message})`);
    }
  }

  // 닫기: 게이트웨이 세션을 닫고, 화면에 알리고, 말이 하나도 없던 새 대화는 지움
  function finish(session, reason) {
    if (session.closed) return;
    session.closed = true;
    clearInterval(session.timer);
    clearTimeout(session.introTimer);
    sessions.delete(session.id);
    link.unlisten(session.relayId);
    link.request('talk.session.close', {sessionId: session.relayId}).catch(() => {});
    if (session.fresh && !session.saved) {
      try { store.deleteConversation(session.userId, session.conversation.id); } catch { /* 남아도 빈 대화 */ }
    }
    emit(session, {t: 'closed', reason});
    if (session.stream && !session.stream.writableEnded) session.stream.end();
    info(`실시간 음성: 끝 ${Math.round((now() - session.startedAt) / 1000)}초 (${reason}, 주고받은 말 ${session.saved})`);
  }

  const sessionOf = (account, id) => {
    const session = sessions.get(String(id || ''));
    if (!session || session.userId !== account.id) throw new ApiError(404, '음성 대화가 끝났어요. 다시 시작해 주세요.');
    return session;
  };

  async function start(account, body) {
    if (!link.enabled) throw new ApiError(503, '이 서버에서는 실시간 음성 대화를 쓸 수 없어요.');
    const voice = voiceIds.has(body?.voice) ? body.voice : DEFAULT_VOICE;
    for (const old of sessions.values()) if (old.userId === account.id) finish(old, 'replaced'); // 계정당 하나
    if (sessions.size >= SESSIONS_MAX) throw new ApiError(429, '지금 음성 대화가 너무 많이 열려 있어요. 잠시 후 다시 해 주세요.');
    if (store.pendingReply(account.id, now())) throw new ApiError(409, '하루가 답하는 중이에요. 답이 끝난 뒤에 시작해 주세요.');

    const existing = body?.conversation ? store.getConversation(account.id, body.conversation) : null;
    const conversation = existing || store.createConversation({userId: account.id, title: LIVE_TITLE, source: 'app', now: now()});
    const params = {
      mode: 'realtime', transport: 'gateway-relay', brain: 'agent-consult', voice, language: 'ko',
      sessionKey: sessionKeyFor(agentIdFor(account.id), sessionName(conversation)),
    };
    let created;
    try {
      created = await link.request('talk.session.create', params).catch(async () => {
        link.reset(); // 게이트웨이를 다시 켠 뒤일 수 있음 → 새로 연결해 한 번 더
        return link.request('talk.session.create', params);
      });
    } catch (error) {
      if (!existing) { try { store.deleteConversation(account.id, conversation.id); } catch { /* 빈 대화 */ } }
      log.error(`실시간 음성: 세션 만들기 실패 (${String(error?.message ?? error).slice(0, 120)})`);
      throw new ApiError(503, '실시간 음성 대화를 시작하지 못했어요.');
    }
    const session = {
      id: newSessionId(), relayId: created.sessionId, userId: account.id, conversation, fresh: !existing, titled: false,
      saved: 0, lastSavedAt: 0, quietBytes: Infinity, ready: false, early: [], earlyBytes: 0, chain: Promise.resolve(), startedAt: now(), lastAudioAt: now(), buffer: [], stream: null, closed: false, ending: false, timer: null,
    };
    sessions.set(session.id, session);
    link.listen(session.relayId, payload => onGatewayEvent(session, payload));
    session.timer = setInterval(() => {
      if (now() - session.lastAudioAt > idleMs) finish(session, 'idle');
      else if (now() - session.startedAt > maxMs) finish(session, 'limit');
    }, 5000);
    session.timer.unref?.();
    info(`실시간 음성: 시작 (${voice})`);
    return {session: session.id, conversation: conversation.id, voice};
  }

  async function readAudio(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > AUDIO_MAX) throw new ApiError(413, '소리가 너무 커요.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  const routes = [
    // 화면을 열 때 부름 → 게이트웨이 연결을 미리 열어 둠 (첫 음성 대화가 그만큼 빨리 시작)
    {method: 'GET', path: '/api/hunbis/live/voices', access, handle: () => (link.enabled && link.warm?.(), {
      available: link.enabled,
      defaultVoice: DEFAULT_VOICE,
      voices: LIVE_VOICES.map(v => ({...v, sample: existsSync(samplePath(v.id))})),
    })},

    {method: 'GET', path: '/api/hunbis/live/sample', access, ownResponse: true, handle: async ({url, res}) => {
      const id = url.searchParams.get('voice') || '';
      const file = voiceIds.has(id) ? await stat(samplePath(id)).catch(() => null) : null;
      if (!file) throw new ApiError(404, '이 목소리는 들어 볼 수 없어요.');
      res.writeHead(200, {'Content-Type': 'audio/wav', 'Content-Length': file.size, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff'});
      await new Promise((resolve, reject) => createReadStream(samplePath(id)).on('error', reject).on('end', resolve).pipe(res));
    }},

    {method: 'POST', path: '/api/hunbis/live/start', access, handle: ({body, account}) => start(account, body)},

    {method: 'POST', path: '/api/hunbis/live/audio', access, rawBody: true, handle: async ({url, req, account}) => {
      const session = sessionOf(account, url.searchParams.get('s'));
      const audio = await readAudio(req);
      session.lastAudioAt = now();
      if (audio.length < 2) return {ok: true};
      const pcm = audio.subarray(0, audio.length - (audio.length % 2));
      if (session.intro === 'sending') return {ok: true};
      if (!session.ready) {
        if (session.earlyBytes + pcm.length <= EARLY_MAX) { session.early.push(pcm); session.earlyBytes += pcm.length; }
        return {ok: true};
      }
      await append(session, pcm);
      if (session.closed) throw new ApiError(410, '음성 대화가 끊겼어요. 다시 시작해 주세요.');
      return {ok: true};
    }},

    {method: 'GET', path: '/api/hunbis/live/events', access, ownResponse: true, handle: ({url, req, res, account}) => {
      const session = sessionOf(account, url.searchParams.get('s'));
      res.writeHead(200, {'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
      if (session.stream && !session.stream.writableEnded) session.stream.end(); // 화면이 다시 붙으면 새 연결로
      session.stream = res;
      for (const line of session.buffer.splice(0)) res.write(line);
      // 화면이 닫히면(연결 끊김) 음성 대화도 끝냄
      req.on('close', () => { if (session.stream === res) finish(session, 'left'); });
    }},

    {method: 'POST', path: '/api/hunbis/live/interrupt', access, handle: async ({body, account}) => {
      const session = sessionOf(account, body?.session);
      await link.request('talk.session.cancelOutput', {sessionId: session.relayId}).catch(() => {});
      return {ok: true};
    }},

    {method: 'POST', path: '/api/hunbis/live/stop', access, handle: ({body, account}) => {
      const session = sessions.get(String(body?.session || ''));
      if (session && session.userId === account.id) finish(session, 'stop');
      return {ok: true};
    }},
  ];

  return {routes: routes.map(route => ({...route, core: true})), sessions, closeAll: () => { for (const session of [...sessions.values()]) finish(session, 'shutdown'); }};
}
