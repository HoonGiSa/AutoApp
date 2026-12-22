import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {HUNBIS} from '../auth/access.mjs';

// 나의 하루 (하루 탭 왼쪽 패널): 하루에 연결된 AI의 사용량 한도. GET /api/hunbis/usage → {updatedAt, ais: [{id, name, role, plan, windows: [{label, used, resetAt}], error}]}
// - GPT(ChatGPT 구독): 오픈클로 게이트웨이의 usage.status (WebSocket, 읽기 권한만). 계정 이메일·잔액도 오지만 버림.
// - 클로드(대체 모델, 미니서버의 Claude Code 로그인): Claude Code의 /usage 명령(모델을 부르지 않음, 요금 0). 로그인 토큰을 직접 읽지 않음.
//   명령이 모델에게 질문으로 가 버리면(차례 수가 0이 아님) 사용량이 나가므로, 그때는 서버를 다시 켤 때까지 더 부르지 않음.
// - 두 AI 모두 하루를 쓰는 계정들이 같이 쓰는 한도라 누구에게나 같은 값. 1분 동안은 받아 둔 값을 씀.

const CACHE_MS = 60 * 1000;
const GATEWAY_MS = 15 * 1000;
const CLAUDE_MS = 30 * 1000;
const KST = 9 * 3600 * 1000;

const LABELS = {'5h': '5시간 한도', Week: '주간 한도'};
const percent = value => Math.min(100, Math.max(0, Math.round(Number(value))));

// 게이트웨이에 한 번 묻고 끊기
export function gatewayCall({settings, method, WebSocketImpl = globalThis.WebSocket, timeoutMs = GATEWAY_MS}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocketImpl(settings.url.replace(/^http/, 'ws'));
    const connectId = randomUUID();
    const callId = randomUUID();
    const finish = (fn, value) => { clearTimeout(timer); try { ws.close(); } catch { /* 이미 닫힘 */ } fn(value); };
    const timer = setTimeout(() => finish(reject, new Error('시간 초과')), timeoutMs);
    const send = (id, name, params) => ws.send(JSON.stringify({type: 'req', id, method: name, params}));
    ws.onerror = () => finish(reject, new Error('연결 실패'));
    ws.onclose = () => finish(reject, new Error('연결 끊김'));
    ws.onmessage = message => {
      let frame;
      try { frame = JSON.parse(message.data); } catch { return; }
      if (frame.type === 'event' && frame.event === 'connect.challenge') {
        send(connectId, 'connect', {
          minProtocol: 4, maxProtocol: 4, client: {id: 'gateway-client', version: '1.0.0', platform: process.platform, mode: 'backend'},
          role: 'operator', scopes: ['operator.read'], caps: [], commands: [], permissions: {}, auth: {token: settings.token()}, locale: 'ko-KR', userAgent: 'haru-server',
        });
      } else if (frame.type === 'res' && frame.ok === false) finish(reject, new Error('게이트웨이가 거절')); // 이유 글에는 설정 값이 섞일 수 있어 옮기지 않음
      else if (frame.type === 'res' && frame.id === connectId) send(callId, method, {});
      else if (frame.type === 'res' && frame.id === callId) finish(resolve, frame.payload);
    };
  });
}

export function gptUsage(payload) {
  const found = (payload?.providers || []).find(p => p.provider === 'openai' || p.provider === 'openai-codex');
  const windows = (found?.windows || []).filter(w => Number.isFinite(Number(w.usedPercent)))
    .map(w => ({label: LABELS[w.label] || String(w.label), used: percent(w.usedPercent), resetAt: Number(w.resetAt) || null}));
  if (!windows.length) throw new Error('한도 정보 없음');
  return {plan: found.plan ? String(found.plan).replace(/^./, c => c.toUpperCase()) : '', windows};
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// 'Dec 22, 2:20pm (Asia/Seoul)' → UTC 밀리초 (연도가 없어 지금과 가까운 해로, 다른 시간대면 null)
export function resetTime(text, now = Date.now()) {
  const m = /([A-Z][a-z]{2}) (\d{1,2}),? (?:at )?(\d{1,2})(?::(\d{2}))?(am|pm) \(Asia\/Seoul\)/.exec(text);
  if (!m || !MONTHS.includes(m[1])) return null;
  const year = new Date(now + KST).getUTCFullYear();
  const at = y => Date.UTC(y, MONTHS.indexOf(m[1]), Number(m[2]), (Number(m[3]) % 12) + (m[5] === 'pm' ? 12 : 0), Number(m[4] || 0)) - KST;
  return at(year) < now - 180 * 86400000 ? at(year + 1) : at(year);
}

// Claude Code /usage가 준 글에서 한도 줄만 (그 아래 기여 항목·안내는 버림)
export function claudeUsage(text, now = Date.now()) {
  const windows = [];
  for (const [, name, used, rest] of String(text).matchAll(/^Current (session|week \(all models\)):\s*(\d+(?:\.\d+)?)% used(.*)$/gm)) {
    windows.push({label: name === 'session' ? '5시간 한도' : '주간 한도', used: percent(used), resetAt: resetTime(rest, now)});
  }
  if (!windows.length) throw new Error('한도 정보 없음');
  return {plan: '', windows};
}

const KEEP_ENV = ['PATH', 'Path', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'SystemRoot', 'SystemDrive', 'ComSpec', 'PATHEXT', 'USERNAME'];
// 하루 서버의 비밀값(.env)은 넘기지 않음. 프로젝트 설정을 읽지 않게 임시 폴더에서 돌림
export function runClaudeUsage({bin, env = process.env, run = execFile}) {
  return new Promise((resolve, reject) => {
    const child = run(bin, ['-p', '/usage', '--output-format', 'json'], {
      cwd: tmpdir(), env: Object.fromEntries(KEEP_ENV.filter(key => env[key]).map(key => [key, env[key]])), timeout: CLAUDE_MS, windowsHide: true, maxBuffer: 1024 * 1024,
    }, (error, stdout) => {
      if (error) return reject(new Error('Claude Code 실행 실패'));
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Claude Code 답을 읽지 못함')); }
    });
    child?.stdin?.end?.();
  });
}

export function createUsage({settings, env = process.env, now = Date.now, log = console.log,
  askGateway = () => gatewayCall({settings, method: 'usage.status'}),
  claudeBin = env.HARU_CLAUDE_BIN || join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude'),
  askClaude = () => runClaudeUsage({bin: claudeBin, env}), hasClaude = () => existsSync(claudeBin)}) {
  let claudeOff = false;
  let cached = null; // {at, promise}

  const sources = [
    {id: 'gpt', name: 'GPT', role: '평소에 하루가 쓰는 AI예요', read: async () => gptUsage(await askGateway())},
    {id: 'claude', name: '클로드', role: 'GPT 한도가 다 차면 대신 답해요', read: async () => {
      if (claudeOff) throw new Error('꺼 둠');
      const result = await askClaude();
      if (result?.num_turns !== 0) {
        claudeOff = true;
        throw new Error('사용량 명령이 모델에게 감 — 다시 켤 때까지 부르지 않음');
      }
      return claudeUsage(result.result, now());
    }},
  ];

  async function load() {
    const list = sources.filter(source => source.id !== 'claude' || hasClaude());
    const ais = await Promise.all(list.map(async ({id, name, role, read}) => {
      try {
        return {id, name, role, ...(await read())};
      } catch (error) {
        log(`AI 사용량: ${name} 못 받음 (${error.message})`);
        return {id, name, role, plan: '', windows: [], error: '지금은 사용량을 받지 못했어요.'};
      }
    }));
    return {updatedAt: now(), ais};
  }

  function read() {
    if (!cached || now() - cached.at >= CACHE_MS) cached = {at: now(), promise: load()};
    return cached.promise;
  }

  return {read, routes: [{method: 'GET', path: '/api/hunbis/usage', access: `feature:${HUNBIS}`, core: true, handle: read}]};
}
