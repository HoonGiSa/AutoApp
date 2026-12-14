import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

// 미니PC 오픈클로 게이트웨이(/v1/responses, OpenResponses 방식)에 하루 답을 요청하고 SSE로 받습니다.
// - 주소: OPENCLAW_GATEWAY_URL (기본 http://127.0.0.1:18789)
// - 토큰: OPENCLAW_GATEWAY_TOKEN, 없으면 오픈클로 설정 파일(~/.openclaw/openclaw.json)의 gateway.auth.token.
//   토큰은 로그·오류 문구에 담지 않습니다.
// - 같은 user 값이면 오픈클로가 같은 대화(세션)로 이어 줍니다. 하루의 대화마다 이름이 따로라(chat_conversations.session)
//   하루도 대화마다 기억이 따로입니다. 예전 하나뿐이던 대화는 'haru-messenger'.
//   오픈클로 쪽 대화 이름(세션 키)은 agent:<비서>:openresponses-user:<user 값>.
// - 오픈클로는 요청 연결이 끊기면 답 만들기를 멈추므로, 브라우저가 아니라 하루 서버가 이 연결을 끝까지 붙잡습니다.

export const SESSION_USER = 'haru-messenger';
export const sessionKeyFor = (agentId, session) => `agent:${agentId}:openresponses-user:${session}`;
const REPLY_TIMEOUT_MS = 5 * 60 * 1000;

const NO_RESPONSE = /^No response from OpenClaw\.?$/i;

export class GatewayError extends Error {}

// ChatGPT 구독의 사용 한도(5시간·주간)에 걸리면 오픈클로가 cooldown·rate_limit으로 실패를 보냅니다.
// 연결이 끊긴 것처럼 보이지 않게 따로 알려 줍니다. (남은 시간은 미니PC에서 `openclaw models status`로 확인)
const LIMIT_ERROR = /cooldown|rate.?limit|slow down|usage limit|quota/i;
export const LIMIT_MESSAGE = 'ChatGPT 사용 한도에 걸려 하루가 잠시 쉬고 있어요. 한도는 시간이 지나면 풀려요(길면 1시간쯤). 그때 다시 물어봐 주세요.';

export function gatewaySettings(env = process.env) {
  const url = (env.OPENCLAW_GATEWAY_URL || 'http://127.0.0.1:18789').replace(/\/$/, '');
  return {
    url,
    token() {
      if (env.OPENCLAW_GATEWAY_TOKEN) return env.OPENCLAW_GATEWAY_TOKEN;
      try {
        const file = env.OPENCLAW_CONFIG || join(homedir(), '.openclaw', 'openclaw.json');
        return JSON.parse(readFileSync(file, 'utf8')).gateway?.auth?.token || '';
      } catch {
        return '';
      }
    },
  };
}

// SSE 본문을 이벤트 단위({event, data})로 나눕니다.
export async function* readSse(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, {stream: true}).replace(/\r\n/g, '\n');
    let cut;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      let event = 'message';
      const data = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length) yield {event, data: data.join('\n')};
    }
  }
}

const finalText = response => (response?.output || [])
  .filter(item => item.type === 'message')
  .map(item => (item.content || []).map(part => part.text || '').join(''))
  .join('\n\n');

// 미리 깨우기: 오픈클로는 몇 분 쉬면 내부 준비(작업 스레드·DB 연결)를 정리해서, 쉰 뒤 첫 질문은 모델에 보내기까지 약 3초 더 걸립니다.
// 사용자가 말하거나 글을 쓰기 시작할 때 이 요청을 보내 준비를 미리 시키고, 모델에 보내기 전에(WAKE_HOLD_MS) 끊습니다.
// 끊은 요청은 모델을 부르지 않아 ChatGPT 사용량이 없고 대화 기록도 남지 않습니다(세션 이름만 WAKE_SESSION 하나).
// 이미 깨어 있으면 준비가 금방 끝나 모델 호출까지 갈 수 있으므로, 부르는 쪽이 최근에 쓴 비서는 깨우지 않습니다.
export const WAKE_SESSION = 'haru-wake';
export const WAKE_HOLD_MS = 1500;

export function wakeHunbis({settings, agentId, fetchImpl = fetch, holdMs = WAKE_HOLD_MS}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), holdMs);
  return fetchImpl(`${settings.url}/v1/responses`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${settings.token()}`},
    body: JSON.stringify({
      model: `openclaw/${agentId}`,
      user: WAKE_SESSION,
      stream: true,
      input: [{type: 'message', role: 'user', content: '준비 확인이에요. 답하지 않아도 돼요.'}],
    }),
    signal: controller.signal,
  })
    .then(async response => { for await (const _ of response.body || []) { /* 끊길 때까지 버림 */ } })
    .catch(() => {})
    .finally(() => clearTimeout(timer));
}

// 하루에게 묻고, 글이 오는 대로 onDelta(조각)를 부릅니다. 다 받으면 전체 글을 돌려줍니다.
export async function askHunbis({settings, agentId, session = SESSION_USER, content, onDelta = () => {}, fetchImpl = fetch, timeoutMs = REPLY_TIMEOUT_MS, signal = null}) {
  let response;
  try {
    response = await fetchImpl(`${settings.url}/v1/responses`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${settings.token()}`},
      body: JSON.stringify({
        model: `openclaw/${agentId}`,
        user: session,
        stream: true,
        input: [{type: 'message', role: 'user', content}],
      }),
      // signal: 부른 쪽이 도중에 멈출 수 있게 (뒤 작업 중지 — 연결을 끊으면 오픈클로가 그 실행을 멈춤)
      signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new GatewayError('하루에 연결하지 못했어요. 잠시 후 다시 시도하세요.');
  }
  if (!response.ok || !response.body) {
    if (response.status === 429) throw new GatewayError(LIMIT_MESSAGE);
    throw new GatewayError(response.status === 401 || response.status === 403
      ? '하루 연결 설정을 확인해야 해요. 관리자에게 알려주세요.'
      : '하루가 지금 답하지 못했어요. 잠시 후 다시 시도하세요.');
  }
  let text = '';
  try {
    for await (const {event, data} of readSse(response.body)) {
      if (data === '[DONE]') break;
      let payload;
      try { payload = JSON.parse(data); } catch { continue; }
      const type = payload.type || event;
      if (type === 'response.output_text.delta' && typeof payload.delta === 'string') {
        text += payload.delta;
        onDelta(payload.delta);
      } else if (type === 'response.completed') {
        const full = finalText(payload.response);
        if (full && full.length >= text.length && full.startsWith(text)) {
          if (full.length > text.length) onDelta(full.slice(text.length));
          text = full;
        }
      } else if (type === 'response.failed' || type === 'error') {
        const reason = payload.response?.error || payload.error || {};
        if (LIMIT_ERROR.test(`${reason.code || ''} ${reason.message || ''}`)) throw new GatewayError(LIMIT_MESSAGE);
        throw new GatewayError(text ? '답하는 중에 멈췄어요. 다시 물어봐 주세요.' : '하루가 지금 답하지 못했어요. 잠시 후 다시 시도하세요.');
      }
    }
  } catch (error) {
    if (error instanceof GatewayError) throw error;
    throw new GatewayError('답을 받는 중에 연결이 끊겼어요. 다시 물어봐 주세요.');
  }
  // 빈 답, 또는 오픈클로가 모델 답을 못 받았을 때 대신 넣는 영어 문구 → 실패로 (흘려보낸 글은 버림)
  if (!text.trim() || NO_RESPONSE.test(text.trim())) {
    const error = new GatewayError('하루가 지금 답하지 못했어요. 잠시 후 다시 물어봐 주세요.');
    error.discardPartial = true;
    throw error;
  }
  return text;
}
