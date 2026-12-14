import {canUse} from '../../core/auth/access.mjs';
import {ApiError} from '../../core/errors.mjs';
import {CATCH_UP_MS, FEATURE, nextTime, plan, repeatText, TEXT_MAX, whenText} from './service.mjs';

// 브리핑의 규칙: 때가 되면 담긴 부탁을 하루에게 한 번에 물어 답을 알림 하나로 보냅니다 (알림 예약은 service.mjs).
// 반복 브리핑 = '시간대'(계정당 5개): 시간대 하나에 부탁 여러 개, 답은 시간대마다 전용 대화에 쌓임.
// 반복 없는 한 번짜리 브리핑은 따로 5개까지, 울리면 지워지고 답은 '한 번짜리 브리핑' 대화 하나에 쌓임.
// 하루에게 묻는 함수는 server.mjs가 메신저를 만든 뒤 setBriefer로 넣습니다(core/hunbis/briefing.mjs).

export const SLOTS_MAX = 5; // 시간대(반복 브리핑) 수 — 하루를 부르는 일이라 적게
export const ONCE_MAX = 5; // 아직 안 울린 한 번짜리 브리핑 수
export const ITEMS_MAX = 5; // 브리핑 하나에 담는 부탁 수
export const NAME_MAX = 30;
const HUNBIS = 'hunbis';
const BUSY_WAIT_MS = 30 * 1000; // 하루가 다른 답을 하는 중이면 이만큼 기다렸다 다시
const BUSY_TRIES = 10;
const BODY_MAX = 160;

const tidy = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const short = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

// 부탁 목록 (items가 없으면 text 하나). 같은 부탁은 한 번만
function cleanItems(input) {
  const raw = Array.isArray(input.items) ? input.items : input.text !== undefined && input.text !== null ? [input.text] : [];
  const items = [...new Set(raw.map(tidy).filter(Boolean))];
  if (!items.length) throw new ApiError(400, '하루에게 무엇을 부탁할지 적어 주세요.');
  if (items.some(item => item.length > TEXT_MAX)) throw new ApiError(400, `부탁 하나는 ${TEXT_MAX}자까지예요.`);
  if (items.length > ITEMS_MAX) throw new ApiError(400, `브리핑 하나에 부탁은 ${ITEMS_MAX}개까지 담을 수 있어요.`);
  return items;
}

// 이름을 안 지었을 때: 시간대는 시각으로('아침 브리핑'), 한 번짜리는 부탁 글로
export function defaultName(items, repeat) {
  if (!repeat) return short(items.length > 1 ? `${items[0]} 외 ${items.length - 1}개` : items[0], NAME_MAX);
  const hour = repeat.clock / 60;
  return `${hour < 5 ? '새벽' : hour < 11 ? '아침' : hour < 14 ? '점심' : hour < 18 ? '오후' : hour < 22 ? '저녁' : '밤'} 브리핑`;
}
const ruleKey = repeat => JSON.stringify([repeat.freq, repeat.clock, [...(repeat.days || [])].sort(), repeat.day || 0]);
// 하루에게 물을 글: 부탁이 여러 개면 번호를 붙여 한 번에
export const questionOf = items => (items.length === 1 ? items[0] : `다음 ${items.length}가지를 알려 주세요.\n${items.map((item, i) => `${i + 1}. ${item}`).join('\n')}`);

export function createBriefingService({store, accounts, notify, now = () => Date.now(), log = console, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), paused = () => false}) {
  let briefer = null; // 하루에게 대신 묻는 함수
  const working = new Set(); // 만드는 중인 브리핑

  // 브리핑은 예약 권한 + 하루 권한이 있어야 함
  const allowed = account => Boolean(briefer) && canUse(account, FEATURE) && canUse(account, HUNBIS);
  function check(account) {
    if (!allowed(account)) throw new ApiError(403, '브리핑은 하루(AI 비서)를 쓰는 계정만 걸 수 있어요.');
  }
  const view = (item, t) => ({
    id: item.id, name: item.name, items: item.items, at: item.nextAt, enabled: item.enabled, once: !item.repeat,
    when: whenText(item.nextAt, t), ...(item.repeat ? {repeat: repeatText(item.repeat), rule: item.repeat} : {}),
  });
  function own(account, id) {
    const item = store.get(String(id || ''), account.id);
    if (!item) throw new ApiError(404, '그 브리핑을 찾지 못했어요.');
    return item;
  }
  // 개수 검사: 시간대와 한 번짜리를 따로 셈 (current: 고치는 중인 것은 빼고)
  function checkCount(account, repeat, current = null) {
    const same = store.listOf(account.id).filter(other => other.id !== current?.id && Boolean(other.repeat) === Boolean(repeat));
    if (repeat && same.length >= SLOTS_MAX) throw new ApiError(400, `브리핑 시간대는 ${SLOTS_MAX}개까지 둘 수 있어요. 있는 시간대에 부탁을 더하거나 안 쓰는 시간대를 지워 주세요.`);
    if (!repeat && same.length >= ONCE_MAX) throw new ApiError(400, `한 번짜리 브리핑은 ${ONCE_MAX}개까지 걸어 둘 수 있어요.`);
  }

  // 브리핑 하나: 담긴 부탁을 한 번에 하루에게 묻고(답하는 중이면 기다렸다 다시) 답을 알림 하나로. 못 만들면 그렇다고만 알림
  async function run(item, firedAt) {
    const account = accounts.get(item.userId);
    const title = short(`하루 브리핑 · ${item.name}`, 60);
    let result = null;
    let failure = '하루가 계속 다른 답을 하는 중이었어요.';
    for (let attempt = 0; attempt < BUSY_TRIES && !result; attempt += 1) {
      try {
        result = await briefer({account, text: questionOf(item.items), title: item.name, conversationId: item.conversationId, shared: !item.repeat});
      } catch (error) {
        if (!(error instanceof ApiError)) { log.error?.(`브리핑 실패: ${error.message}`); failure = '하루가 지금 답하지 못했어요.'; break; }
        if (error.status !== 409) { failure = error.message; break; }
        await wait(BUSY_WAIT_MS);
      }
    }
    if (item.repeat && result?.conversationId && result.conversationId !== item.conversationId) store.setConversation(item.id, result.conversationId);
    await notify(item.userId, {
      title,
      body: result?.ok ? short(result.text || '답이 왔어요.', BODY_MAX) : `브리핑을 만들지 못했어요. ${result?.error || failure}`,
      url: result?.conversationId ? `/hunbis/?c=${encodeURIComponent(result.conversationId)}` : '/schedule/briefing/',
      tag: `briefing-${item.id}-${firedAt}`, // 울릴 때마다 다른 꼬리표
    });
  }

  return {
    // brief({account, text, title, conversationId, shared}) → {ok, text | error, conversationId}, 답하는 중이면 ApiError(409)
    setBriefer(fn) { briefer = fn; },
    // 만드는 중인 브리핑이 다 끝날 때까지 (테스트용)
    settled: () => Promise.all([...working]),

    // 하루 권한이 없으면 allowed: false (화면이 안내만 보여 줌)
    list(account) {
      const t = now();
      const items = allowed(account) ? store.listOf(account.id).map(item => view(item, t)) : [];
      return {
        allowed: allowed(account), slots: items.filter(item => !item.once), once: items.filter(item => item.once),
        limits: {slots: SLOTS_MAX, once: ONCE_MAX, items: ITEMS_MAX}, ...(paused(account.id) ? {paused: true} : {}),
      };
    },

    // {items: [부탁…] (또는 text 하나), name?, 때: inMinutes 또는 time(HH:MM) + date? + repeat? + days? — 알림 예약과 같은 규칙}
    // 같은 때에 울리는 시간대가 이미 있으면 새로 만들지 않고 그 시간대에 부탁을 더함(결과에 merged: true)
    // conversationId: 결과를 올릴 대화를 정해 둘 때(하루 비서 대화에서 건 브리핑). 없으면 브리핑 전용 대화
    create(account, input = {}, {conversationId = null} = {}) {
      check(account);
      const t = now();
      const added = cleanItems(input);
      const {nextAt, repeat} = plan(input, t);
      const slot = repeat ? store.listOf(account.id).find(other => other.repeat && ruleKey(other.repeat) === ruleKey(repeat)) : null;
      if (slot) {
        const items = [...new Set([...slot.items, ...added])];
        if (items.length > ITEMS_MAX) throw new ApiError(400, `‘${slot.name}’에는 부탁이 이미 ${slot.items.length}개 있어요. 브리핑 하나에 ${ITEMS_MAX}개까지 담을 수 있어요.`);
        store.update(slot.id, account.id, {name: slot.name, items, nextAt: nextTime(slot.repeat, t), repeat: slot.repeat});
        return {...view(store.get(slot.id, account.id), t), merged: true};
      }
      checkCount(account, repeat);
      const id = store.create({userId: account.id, name: short(tidy(input.name), NAME_MAX) || defaultName(added, repeat), items: added, nextAt, repeat, now: t});
      if (conversationId) store.setConversation(id, conversationId);
      return view(store.get(id, account.id), t);
    },

    // 고치기: 준 것만 바꿈 — name, items(부탁 목록 전체), 때(하나라도 주면 통째로 다시 정함). 고치면 켜짐
    update(account, input = {}) {
      check(account);
      const item = own(account, input.id);
      const t = now();
      const timed = ['inMinutes', 'time', 'date', 'repeat', 'days'].some(key => input[key] !== undefined && input[key] !== null);
      let {nextAt, repeat} = item;
      if (timed) ({nextAt, repeat} = plan(input, t));
      else if (nextAt <= t && repeat) nextAt = nextTime(repeat, t);
      if (nextAt <= t) throw new ApiError(400, '이미 지난 브리핑이에요. 언제 알릴지도 같이 정해 주세요.');
      checkCount(account, repeat, item);
      const items = Array.isArray(input.items) || input.text !== undefined ? cleanItems(input) : item.items;
      // 이름: 준 이름 → 비워서 주면 새로 지음 → 안 줬으면 그대로(자동으로 지은 이름은 때·부탁이 바뀌면 따라감)
      const auto = item.name === defaultName(item.items, item.repeat);
      const name = input.name !== undefined ? short(tidy(input.name), NAME_MAX) || defaultName(items, repeat) : auto ? defaultName(items, repeat) : item.name;
      store.update(item.id, account.id, {name, items, nextAt, repeat});
      return view(store.get(item.id, account.id), t);
    },

    // 시간대 켜고 끄기. 다시 켜면 지금 다음 때부터
    setEnabled(account, {id, enabled} = {}) {
      check(account);
      const item = own(account, id);
      const t = now();
      let nextAt = item.nextAt;
      if (enabled && nextAt <= t) {
        if (!item.repeat) throw new ApiError(400, '이미 지난 브리핑이에요. 지우고 새로 만들어 주세요.');
        nextAt = nextTime(item.repeat, t);
      }
      store.setEnabled(item.id, account.id, Boolean(enabled), nextAt);
      return view(store.get(item.id, account.id), t);
    },

    // 권한이 꺼진 뒤에도 자기 것은 지울 수 있음
    remove(account, {id} = {}) {
      const item = own(account, id);
      store.remove(item.id);
      return {ok: true, name: item.name};
    },

    // 때가 된 브리핑을 하루에게 묻기 시작하고 다음 때로 넘김(한 번짜리는 지움). 시작한 수를 돌려줌
    async tick() {
      const t = now();
      let started = 0;
      for (const item of store.due(t)) {
        const late = t - item.nextAt > CATCH_UP_MS; // 서버가 꺼져 있던 동안 지난 것은 10분 안의 것만
        const send = !late && allowed(accounts.get(item.userId)) && !paused(item.userId); // 전부 멈춤이면 하루에게 묻지 않고 다음 때로
        // 먼저 넘겨 두어 같은 브리핑이 되풀이해 울리지 않게
        if (item.repeat) store.advance(item.id, {nextAt: nextTime(item.repeat, t), sentAt: send ? t : null});
        else store.remove(item.id);
        if (!send) continue;
        started += 1;
        const work = run(item, item.nextAt).catch(error => log.error?.(`브리핑 알림 실패: ${error.message}`)).finally(() => working.delete(work));
        working.add(work);
      }
      return started;
    },
  };
}
