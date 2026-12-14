import {canUse} from '../../core/auth/access.mjs';
import {ApiError} from '../../core/errors.mjs';
import {createSettingsStore} from '../../core/settings-store.mjs';
import {CATCH_UP_MS, FEATURE, MINUTE} from './service.mjs';

// 먼저 챙기기 (2026-12-15): 켜 둔 계정은 정한 때(하루 두 번까지)에 하루가 스스로 살펴보고, 먼저 알려 줄 만한 것이 있을 때만 하루 비서 대화와 휴대폰 알림으로 알립니다.
// 알릴 것이 없으면 아무것도 올라오지 않습니다. **기본은 꺼짐** — 계정이 켜야 돎. 그 차례에 하루는 보는 도구만 쓸 수 있습니다(코드가 막음 — core/hunbis/mcp.mjs).
// 묻는 일은 server.mjs가 setNudger로 넣습니다(core/hunbis/nudge.mjs). 값은 계정별 저장(user_settings)에 두지만 화면이 직접 쓰는 값이 아니라 예약 API·하루 도구로만 바꿈(USER_DATA_KEYS에 없음).

export const NUDGE_KEY = 'haru-nudge-v1';
export const NUDGE_TIMES_MAX = 2; // 하루에 살펴보는 횟수
export const NUDGE_DEFAULT = ['08:00'];
const HUNBIS = 'hunbis';
const KST = 9 * 60 * MINUTE;
const BUSY_WAIT_MS = 30 * 1000; // 하루가 다른 답을 하는 중이면 이만큼 기다렸다 다시
const BUSY_TRIES = 10;

const minutesOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
function cleanTimes(input) {
  if (!Array.isArray(input) || !input.length) throw new ApiError(400, '살펴볼 시각을 하나는 정해 주세요.');
  const times = [...new Set(input.map(value => String(value ?? '').trim()))];
  if (times.some(time => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new ApiError(400, '시각은 HH:MM(24시간)으로 적어 주세요. 예: 08:00');
  if (times.length > NUDGE_TIMES_MAX) throw new ApiError(400, `살펴보는 시각은 하루에 ${NUDGE_TIMES_MAX}번까지 정할 수 있어요.`);
  return times.sort();
}

export function createNudge({db, accounts, now = () => Date.now(), log = console, paused = () => false, wait = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
  const settings = createSettingsStore(db);
  let nudger = null; // 하루에게 묻는 함수
  const working = new Set();

  const parse = text => {
    try {
      const value = JSON.parse(text || 'null');
      const times = Array.isArray(value?.times) ? value.times.filter(time => typeof time === 'string' && /^\d\d:\d\d$/.test(time)).slice(0, NUDGE_TIMES_MAX) : [];
      return {on: value?.on === true && times.length > 0, times: times.length ? times : NUDGE_DEFAULT, sent: typeof value?.sent === 'string' ? value.sent : ''};
    } catch {
      return {on: false, times: NUDGE_DEFAULT, sent: ''};
    }
  };
  const read = userId => parse(settings.list(userId)[NUDGE_KEY]);
  const write = (userId, value) => settings.set(userId, NUDGE_KEY, JSON.stringify(value), now());
  const allowed = account => Boolean(nudger && account) && canUse(account, FEATURE) && canUse(account, HUNBIS);
  const view = account => {
    const {on, times} = read(account.id);
    return {allowed: allowed(account), on: allowed(account) && on, times, limit: NUDGE_TIMES_MAX, ...(paused(account.id) ? {paused: true} : {})};
  };

  // 한 번 살펴보기: 하루가 다른 답을 하는 중이면 기다렸다 다시, 끝내 안 되면 이번은 넘어감(조용히)
  async function run(account) {
    for (let attempt = 0; attempt < BUSY_TRIES; attempt += 1) {
      try {
        return await nudger({account});
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 409) { log.error?.(`먼저 챙기기 실패: ${error.message}`); return null; }
        await wait(BUSY_WAIT_MS);
      }
    }
    return null;
  }

  return {
    // nudge({account}) → {ok, posted}, 하루가 답하는 중이면 ApiError(409)
    setNudger(fn) { nudger = fn; },
    settled: () => Promise.all([...working]),
    get: view,

    // {on?, times?} — 준 것만 바꿈. 켤 때 시각을 안 주면 지금 값(처음이면 08:00)
    set(account, input = {}) {
      if (!allowed(account)) throw new ApiError(403, '먼저 챙기기는 하루(AI 비서)를 쓰는 계정만 쓸 수 있어요.');
      const current = read(account.id);
      const times = input.times !== undefined && input.times !== null ? cleanTimes(input.times) : current.times;
      const on = input.on !== undefined && input.on !== null ? input.on === true : current.on;
      write(account.id, {on, times, sent: current.sent});
      return view(account);
    },

    // 지금 한 번 살펴보기 (화면의 단추). quiet: 휴대폰 알림 없이 → {posted: 올라온 글이 있는지}
    async tryNow(account, {quiet = false} = {}) {
      if (!allowed(account)) throw new ApiError(403, '먼저 챙기기는 하루(AI 비서)를 쓰는 계정만 쓸 수 있어요.');
      const result = await nudger({account, quiet: quiet === true});
      if (!result?.ok) throw new ApiError(502, '하루가 지금 살펴보지 못했어요. 잠시 뒤에 다시 해 주세요.');
      return {posted: result.posted, conversationId: result.conversationId};
    },

    // 때가 된 계정을 살펴보기 시작 (한 시각에 한 번, 서버가 꺼져 있던 동안 지난 것은 10분 안의 것만). 시작한 수를 돌려줌
    async tick() {
      const t = now();
      const local = new Date(t + KST);
      const day = local.toISOString().slice(0, 10);
      const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
      let started = 0;
      for (const row of settings.listByKey(NUDGE_KEY)) {
        const value = parse(row.value);
        if (!value.on) continue;
        const time = value.times.find(slot => minute >= minutesOf(slot) && (minute - minutesOf(slot)) * MINUTE <= CATCH_UP_MS && value.sent !== `${day} ${slot}`);
        if (!time) continue;
        write(row.userId, {on: true, times: value.times, sent: `${day} ${time}`}); // 먼저 적어 두어 같은 때에 되풀이하지 않게
        const account = accounts.get(row.userId);
        if (!allowed(account) || paused(row.userId)) continue; // 전부 멈춤이면 살펴보지 않음
        started += 1;
        const work = run(account).catch(error => log.error?.(`먼저 챙기기 실패: ${error.message}`)).finally(() => working.delete(work));
        working.add(work);
      }
      return started;
    },
  };
}

// 하루 도구 (schedule_nudge)
export function nudgeTools({nudge}) {
  return [{
    name: 'nudge',
    description: '먼저 챙기기를 켜거나 끄고, 지금 어떻게 돼 있는지 봅니다. 켜 두면 정한 시각(하루 두 번까지)에 하루가 스스로 일정·날씨·메일 제목·걸어 둔 예약·기억해 둔 것 등을 살펴보고, 사용자에게 먼저 알려 줄 만한 것이 있을 때만 하루 비서 대화와 휴대폰 알림으로 알립니다(없으면 아무것도 보내지 않음). '
      + '그 차례에는 보기만 하고 무엇을 만들거나 바꾸거나 보내지 않습니다. 기본은 꺼짐이고 사용자가 원할 때만 켭니다. on: 켜기·끄기, times: 살펴볼 시각 HH:MM 목록(없으면 지금 값, 처음이면 08:00). 아무것도 안 주면 지금 상태만 돌려줍니다. '
      + '"매일 아침 날씨 알려 줘"처럼 정해진 것을 알려 달라는 부탁은 schedule_briefing_add.',
    input: {
      type: 'object',
      properties: {
        on: {type: 'boolean'},
        times: {type: 'array', items: {type: 'string'}, description: '살펴볼 시각 HH:MM (24시간, 한국 시간), 두 개까지'},
      },
      additionalProperties: false,
    },
    run: async ({args, account}) => {
      const changed = args.on !== undefined || args.times !== undefined;
      const {on, times} = changed ? nudge.set(account, args) : nudge.get(account);
      return {on, times};
    },
  }];
}
