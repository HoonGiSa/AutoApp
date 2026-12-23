import {createHash} from 'node:crypto';
import {canUse, HUNBIS} from '../auth/access.mjs';
import {Reply} from '../reply.mjs';
import {BACK_SCOPE} from './names.mjs';
import {createSettingsStore} from '../settings-store.mjs';

// 하루(오픈클로)가 하루 기능을 도구로 쓰는 MCP 서버입니다. 주소: POST /api/mcp (Streamable HTTP, JSON 응답)
// - 인증: 계정별 기기 토큰 (Authorization: Bearer haru_..., scopes에 'hunbis'). 오픈클로에는 사람마다 다른 토큰으로 등록합니다.
//   뒤 실행 전용 비서(브리핑·모니터링)는 scopes가 'hunbis-back'인 다른 토큰을 써서, 사용자와의 대화와 동시에 돌아도 어느 쪽 호출인지 압니다(talk의 back).
// - 도구는 각 기능 모듈의 tools에서 모읍니다 (modules/<id>/tools.mjs). 이름은 '<모듈 id>_<도구 이름>'.
//   그 계정이 쓸 수 있는 기능의 도구만 보여주고, 부를 때도 다시 검사합니다. 새 모듈에 tools를 적으면 자동으로 늘어납니다.
// - 오픈클로는 먼저 server/discover(2026-07-28 방식)를 보내고, 모른다고 답하면 initialize 방식으로 다시 연결합니다.

export const MCP_PATH = '/api/mcp';
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const RESULT_MAX = 12000; // 도구 결과 최대 글자 수 (AI에게 넘기는 양)

// 하루에게 주는 사용 안내 (오픈클로가 도구 목록과 함께 전달, 2000자 이내)
export const MCP_INSTRUCTIONS = [
  '하루(Haru)는 이 사용자의 가족용 생활 앱입니다. 이 서버의 도구는 하루에 있는 기능과 사용자의 저장 정보(저장한 길, 날씨 지역 등)를 씁니다.',
  '대중교통·날씨·캘린더(일정)처럼 하루 도구가 다루는 일은 반드시 하루 도구를 먼저 쓰세요.',
  '질문 앞에 [하루 앱 자료]가 붙어 있으면 하루 서버가 이 도구로 미리 받아 둔 결과이니, 맞는 자료면 도구를 다시 부르지 말고 그대로 쓰세요.',
  '하루 도구가 없거나, 실패하거나, 답이 부족할 때만 다른 도구(웹 검색 등)를 쓰세요. 그때는 하루가 아닌 다른 출처라고 밝히세요.',
].join('\n');

const rpcError = (id, code, message) => ({jsonrpc: '2.0', id: id ?? null, error: {code, message}});
const rpcResult = (id, result) => ({jsonrpc: '2.0', id, result});

// 도구에 넘기는 userData(key): 그 계정이 하루에 저장한 값 (설정 저장소, JSON). 미리 챙기기(prefetch.mjs)도 같이 씀
export function userDataReader(settings, userId) {
  const values = settings.list(userId);
  return key => {
    try { return values[key] ? JSON.parse(values[key]) : null; } catch { return null; }
  };
}

export const LOOK_ONLY = '지금은 하루가 먼저 살펴보는 차례라 보는 도구만 쓸 수 있어요. 만들기·고치기·지우기·보내기·작업 시작은 사용자가 그러라고 한 뒤에 할 수 있으니, 지금은 제안만 해 주세요.';
export function collectTools(modules) {
  return modules.flatMap(module => (module.tools || []).map(tool => ({...tool, module: module.id, fullName: `${module.id}_${tool.name}`})));
}

// 도구 목록의 표시: 이름·설명·입력이 바뀌면 달라짐. 하루 동기화가 오픈클로에 적는 MCP 주소 뒤에 붙임(?tools=…)
// 오픈클로는 도구 목록을 기억해 두고 이어지는 대화에는 옛 목록을 계속 씀 → 새 도구를 반영해도 하루가 모름(2026-12-23 미니앱 도구가 없어 HTML 파일을 줌).
// 주소가 달라지면 새 연결로 보고 목록을 다시 받음.
export function toolsMark(modules) {
  const list = collectTools(modules).map(tool => [tool.fullName, tool.description, tool.input]);
  return createHash('sha256').update(JSON.stringify([MCP_INSTRUCTIONS, list])).digest('hex').slice(0, 12);
}

// talk(account, {back}): 이 호출이 온 대화 정보(없으면 null) — 도구가 '어느 대화에서 부탁받았는지' 알아야 할 때 (core/hunbis/talk.mjs)
export function createMcpRoutes({db, store, modules, talk = () => null}) {
  const settings = createSettingsStore(db);
  const tools = collectTools(modules);

  function who(req) {
    const header = req?.headers?.authorization || '';
    const found = header.startsWith('Bearer ') ? store.findDeviceToken(header.slice(7).trim()) : null;
    const back = Boolean(found?.scopes.includes(BACK_SCOPE));
    if (!found || !(back || found.scopes.includes(HUNBIS)) || !canUse(found.account, HUNBIS)) return null;
    return {...found, back};
  }

  const visible = account => tools.filter(tool => canUse(account, tool.module));

  const userData = userId => userDataReader(settings, userId);

  async function callTool(found, params) {
    const tool = visible(found.account).find(t => t.fullName === params?.name);
    if (!tool) return {content: [{type: 'text', text: '쓸 수 없는 도구예요.'}], isError: true};
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    // 보기만 하는 차례(먼저 챙기기 — 사용자가 시키지 않았는데 하루가 살펴보는 때): 도구 정의에 readOnly: true가 있는 것만. 새 도구는 적지 않으면 막힘
    const info = talk(found.account, {back: found.back});
    if (info?.readOnly && !tool.readOnly) return {content: [{type: 'text', text: LOOK_ONLY}], isError: true};
    store.audit({userId: found.account.id, via: 'hunbis', action: 'tool', detail: {tool: tool.fullName}});
    try {
      const result = await tool.run({args, account: found.account, userData: userData(found.account.id), talk: info});
      const text = JSON.stringify(result);
      return {content: [{type: 'text', text: text.length > RESULT_MAX ? `${text.slice(0, RESULT_MAX)}…(생략)` : text}]};
    } catch (error) {
      // 사용자에게 보여줄 오류(ApiError)만 그대로, 나머지는 일반 문구 (키·주소가 섞이지 않게)
      const message = error.status ? error.message : '하루에서 처리하지 못했어요. 잠시 후 다시 시도하세요.';
      return {content: [{type: 'text', text: message}], isError: true};
    }
  }

  async function answer(found, message) {
    const {id, method, params} = message || {};
    const isNotification = id === undefined || id === null;
    if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return rpcError(id, -32600, 'Invalid Request');
    if (isNotification) return null; // notifications/initialized 등은 답하지 않음
    switch (method) {
      case 'initialize': {
        const asked = params?.protocolVersion;
        return rpcResult(id, {
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: {tools: {listChanged: false}},
          serverInfo: {name: 'haru', title: '하루', version: '1'},
          instructions: MCP_INSTRUCTIONS,
        });
      }
      case 'ping':
        return rpcResult(id, {});
      case 'tools/list':
        return rpcResult(id, {
          tools: visible(found.account).map(t => ({name: t.fullName, description: t.description, inputSchema: t.input})),
        });
      case 'tools/call':
        return rpcResult(id, await callTool(found, params));
      default:
        return rpcError(id, -32601, `Method not found: ${method}`); // server/discover도 여기로 → 오픈클로가 initialize로 다시 연결
    }
  }

  async function handle({body, req}) {
    const found = who(req);
    if (!found) return new Reply({status: 401, body: rpcError(null, -32001, '하루 토큰이 없거나 권한이 없어요.')});
    const batch = Array.isArray(body);
    const answers = (await Promise.all((batch ? body : [body]).map(message => answer(found, message)))).filter(Boolean);
    if (!answers.length) return new Reply({status: 202, body: {}});
    return batch ? answers : answers[0];
  }

  // access 'public': 로그인 쿠키가 아니라 위의 기기 토큰으로 직접 검사합니다.
  return [
    {method: 'POST', path: MCP_PATH, access: 'public', core: true, handle},
    {method: 'GET', path: MCP_PATH, access: 'public', core: true, handle: () => new Reply({status: 405, body: {error: 'POST만 받아요.'}})},
  ];
}
