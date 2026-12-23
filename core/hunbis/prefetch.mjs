import {canUse} from '../auth/access.mjs';
import {createSettingsStore} from '../settings-store.mjs';
import {collectTools, userDataReader} from './mcp.mjs';

// 미리 챙기기: 하루(오픈클로)에게 묻기 전에, 질문과 관련된 하루 기능 자료를 하루 서버가 먼저 받아 질문 앞에 붙여 보냅니다.
// 하루가 도구를 부르고 결과를 받아 다시 답을 쓰는 모델 왕복(한 번에 2~9초)을 줄여서 답이 빨라집니다.
// 앱 채팅·음성 대화·시리 모두 messenger.startChat을 거치므로 셋 다 적용됩니다.
//
// 도구 약속(모든 모듈 공통, AGENTS.md 참고): 도구에 prefetch({text, userData})를 적으면 이 장치가 자동으로 씁니다.
//   - account도 함께 받습니다(그 계정의 미니앱 이름처럼 DB를 바로 볼 때).
//   - 이 질문에 그 도구를 미리 돌릴지 정해서, 돌릴 거면 도구 인자(args 객체), 아니면 null을 돌려줍니다.
//   - 글만 보고 빨리 정합니다(네트워크 없이). 실제로 자료를 받는 건 도구의 run입니다.
// 계정이 쓸 수 없는 기능의 도구는 돌리지 않고, 시간이 넘거나 실패한 도구는 빼고 보냅니다(그때는 하루가 지금처럼 직접 도구를 씀).
//
// 깨울 때 미리 받기(warm): 도구에 warm({userData}) → args | null을 적으면, 미리 깨우기(/api/hunbis/wake, 시리 단축어 맨 앞) 때
// 그 인자로 도구를 한 번 돌려 결과를 버립니다. 모듈의 캐시가 채워져서, 사용자가 말을 마치고 물을 때 미리 챙기기가 바로 끝납니다.
// 깨우기 요청은 기다리지 않고(뒤에서 동시에), 받는 중에 질문이 오면 모듈 캐시가 같은 요청을 이어받게 만듭니다(날씨는 promise를 캐시).
// 자주 묻고 몇 분 지나도 쓸 만한 자료만 적습니다(날씨 = 저장한 첫 지역). 실시간 도착 정보처럼 금방 바뀌는 건 적지 않습니다.

export const PREFETCH_TIMEOUT_MS = 3000;
const RESULT_MAX = 6000; // 도구 하나 결과 최대 글자 수
const FOLLOW_UP_TEXT_MAX = 30; // 이어 묻기로 볼 이번 질문 길이 (긴 말은 새 이야기일 가능성이 큼)

const kstTime = date => date.toLocaleTimeString('ko-KR', {timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false});

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); })]).finally(() => clearTimeout(timer));
}

export function createPrefetcher({db, modules, timeoutMs = PREFETCH_TIMEOUT_MS, now = () => new Date(), log = console}) {
  const settings = createSettingsStore(db);
  // 도구 목록은 처음 쓸 때 모음: 메일·둘러보기처럼 이 장치보다 뒤에 만들어지는 도구 묶음은 add()로 더함 (예전엔 기능 모듈만 봐서 메일 도구의 prefetch가 돌지 않았음)
  const sources = [...modules];
  let all = null;
  const allTools = () => (all ||= collectTools(sources));
  const add = module => { sources.push(module); all = null; };
  const tools = {get list() { return allTools().filter(tool => typeof tool.prefetch === 'function'); }, get length() { return this.list.length; }, [Symbol.iterator]() { return this.list[Symbol.iterator](); }};
  const warmTools = {[Symbol.iterator]() { return allTools().filter(tool => typeof tool.warm === 'function')[Symbol.iterator](); }};

  // 깨울 때 미리 받기 → 끝나면 돌린 도구 수 (실패해도 던지지 않음, 부르는 쪽은 기다리지 않아도 됨)
  async function warm(account) {
    const userData = userDataReader(settings, account.id);
    const runs = [];
    for (const tool of warmTools) {
      if (!canUse(account, tool.module)) continue;
      let args = null;
      try { args = tool.warm({userData}); } catch { args = null; }
      if (args && typeof args === 'object') runs.push({tool, args});
    }
    if (!runs.length) return 0;
    const results = await Promise.all(runs.map(async ({tool, args}) => {
      const t0 = Date.now();
      try {
        await withTimeout(Promise.resolve(tool.run({args, account, userData})), timeoutMs * 2);
        return `${tool.fullName} ${Date.now() - t0}ms`;
      } catch {
        return `${tool.fullName} 실패 ${Date.now() - t0}ms`;
      }
    }));
    log.log?.(`깨울 때 미리 받기: ${results.join(', ')}`);
    return runs.length;
  }

  function planFor(account, text, userData) {
    const plans = [];
    for (const tool of tools) {
      if (!canUse(account, tool.module)) continue;
      let args = null;
      try { args = tool.prefetch({text, userData, account}); } catch { args = null; }
      if (args && typeof args === 'object') plans.push({tool, args});
    }
    return plans;
  }

  // → 질문 앞에 붙일 글 (챙긴 게 없으면 '')
  // previous: 같은 대화의 바로 앞 질문(몇 분 안). 이번 질문에 기능 말이 없고 짧으면 '이번 질문 + 앞 질문'으로 한 번 더 봄
  //   ('어제 날씨 알려줘' → '오늘이랑 비교해줘', '내일 날씨 어때' → '부산은?'). 이번 질문을 앞에 둬서 지역·날짜는 이번 말이 먼저.
  async function gather(account, text, {previous = ''} = {}) {
    if (!text || !tools.length) return '';
    const userData = userDataReader(settings, account.id);
    let plans = planFor(account, text, userData);
    if (!plans.length && previous && text.length <= FOLLOW_UP_TEXT_MAX) plans = planFor(account, `${text} ${previous}`, userData);
    if (!plans.length) return '';
    const started = Date.now();
    const results = await Promise.all(plans.map(async ({tool, args}) => {
      const t0 = Date.now();
      try {
        const result = await withTimeout(Promise.resolve(tool.run({args, account, userData})), timeoutMs);
        const json = JSON.stringify(result);
        return {ok: true, name: tool.fullName, args, ms: Date.now() - t0, json: json.length > RESULT_MAX ? `${json.slice(0, RESULT_MAX)}…(생략)` : json};
      } catch (error) {
        return {ok: false, name: tool.fullName, ms: Date.now() - t0, why: error.message === 'timeout' ? 'timeout' : 'fail'};
      }
    }));
    // 어떤 도구를 얼마나 걸려 챙겼는지만 남김 (질문·장소는 남기지 않음)
    log.log?.(`미리 챙기기: ${results.map(r => `${r.name} ${r.ok ? '' : `${r.why} `}${r.ms}ms`).join(', ')} (모두 ${Date.now() - started}ms)`);
    const found = results.filter(r => r.ok);
    if (!found.length) return '';
    return [
      `[하루 앱 자료] 질문과 관련해 하루 서버가 하루 도구로 미리 받아 둔 자료예요 (${kstTime(now())} 기준, 사용자에겐 안 보임).`,
      '이 자료로 답할 수 있으면 같은 도구를 다시 부르지 말고 바로 답하세요. 질문이 다른 장소·다른 길·다른 날을 묻거나 자료가 부족하면 그때 하루 도구를 쓰세요.',
      ...found.map(r => `- ${r.name} ${JSON.stringify(r.args)} → ${r.json}`),
    ].join('\n');
  }

  return {gather, warm, add, get enabled() { return tools.length > 0; }};
}
