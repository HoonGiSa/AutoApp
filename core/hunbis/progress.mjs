import {randomUUID} from 'node:crypto';

// 뒤 작업의 진행 단계 (2026-12-15): 일꾼이 지금 무슨 도구를 쓰는지 오픈클로 게이트웨이에서 받아 작업 카드에 보여 줌 (피클·닷츠·뮤즈·듀엣의 진행 표시).
// 하루 서버가 일꾼에게 묻는 HTTP 연결(/v1/responses)은 끝날 때 결과 글만 줌(2026-12-15 실험) → 진행은 게이트웨이 WebSocket의 `agent` 이벤트로 받음:
//   {event: 'agent', payload: {sessionKey, stream: 'item', data: {kind: 'tool', phase: 'start', name: 'browser', …}}}
// 연결: 게이트웨이(127.0.0.1)에 토큰으로, 읽기 권한(operator.read)만. 보는 작업이 있을 때만 열고 없으면 닫음. 받은 것 중 지켜보는 세션 것만 쓰고 나머지는 버림.
// 도구 이름만 씀 — 인자·결과·파일 경로(meta)는 쓰지 않음. 연결이 안 되면 조용히 단계 없이(작업은 그대로 돎).
export const RETRY_MS = 5000;

export function createProgress({settings, WebSocketImpl = globalThis.WebSocket, log = console, retryMs = RETRY_MS}) {
  const watchers = new Map(); // sessionKey → onTool(name)
  let socket = null;
  let retry = null;

  function open() {
    if (socket || !watchers.size || !WebSocketImpl) return;
    let ws;
    try {
      ws = new WebSocketImpl(settings.url.replace(/^http/, 'ws'));
    } catch {
      return;
    }
    socket = ws;
    ws.onmessage = message => {
      let frame;
      try { frame = JSON.parse(message.data); } catch { return; }
      if (frame.type === 'event' && frame.event === 'connect.challenge') {
        ws.send(JSON.stringify({type: 'req', id: randomUUID(), method: 'connect', params: {
          minProtocol: 4, maxProtocol: 4, client: {id: 'gateway-client', version: '1.0.0', platform: process.platform, mode: 'backend'},
          role: 'operator', scopes: ['operator.read'], caps: [], commands: [], permissions: {}, auth: {token: settings.token()}, locale: 'ko-KR', userAgent: 'haru-server',
        }}));
      } else if (frame.type === 'res' && frame.ok === false) {
        log.error?.('하루 작업 진행 표시: 게이트웨이가 연결을 받지 않았어요'); // 이유 글에는 설정 값이 섞일 수 있어 남기지 않음
      } else if (frame.type === 'event' && frame.event === 'agent') {
        const {sessionKey, stream, data} = frame.payload || {};
        // 도구 하나에 이벤트가 두 번 옴(하나는 다른 화면용 요약) → itemId가 'tool:'로 시작하는 쪽만
        if (stream === 'item' && data?.kind === 'tool' && data.phase === 'start' && String(data.itemId || '').startsWith('tool:')) {
          try { watchers.get(sessionKey)?.(String(data.name || '')); } catch { /* 표시일 뿐 */ }
        }
      }
    };
    ws.onerror = () => {};
    ws.onclose = () => {
      if (socket === ws) socket = null;
      if (watchers.size && !retry) retry = setTimeout(() => { retry = null; open(); }, retryMs);
      retry?.unref?.();
    };
  }

  return {
    // 그 세션에서 도구를 쓰기 시작할 때마다 onTool(도구 이름). 돌려준 함수를 부르면 그만 봄
    watch(sessionKey, onTool) {
      watchers.set(sessionKey, onTool);
      open();
      return () => {
        watchers.delete(sessionKey);
        if (!watchers.size) {
          clearTimeout(retry);
          retry = null;
          const ws = socket;
          socket = null;
          try { ws?.close(); } catch { /* 이미 닫힘 */ }
        }
      };
    },
    watching: () => watchers.size,
  };
}

// 도구 이름 → 작업 카드에 보일 말 (모르는 도구는 빈 글 = '작업하는 중' 그대로)
const STEPS = [
  [/^browser/, '브라우저로 보는 중'],
  [/search/, '웹에서 찾는 중'],
  [/fetch|web/, '웹 페이지 읽는 중'],
  [/pdf/, 'PDF 읽는 중'],
  [/image/, '그림 보는 중'],
  [/^(write|edit|apply_patch)/, '파일 쓰는 중'],
  [/^(read|ls|glob|grep|find)/, '파일 읽는 중'],
  [/^(exec|bash|shell|process)/, '계산·변환하는 중'],
];
export const stepText = name => STEPS.find(([pattern]) => pattern.test(String(name || '').toLowerCase()))?.[1] || '';
