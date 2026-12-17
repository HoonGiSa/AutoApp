import {canUse} from '../../core/auth/access.mjs';
import {ApiError} from '../../core/errors.mjs';
import {FEATURE, MINUTE, whenText} from './service.mjs';

// 모니터링의 규칙: 정한 간격마다 하루가 뒤에서 **확인만** 하고, 알릴 일이 있을 때만 걸어 둔 대화에 글과 휴대폰 알림으로 알립니다.
// 보는 곳은 두 가지(look): 웹사이트(web — 가격이 얼마 아래로 내려가면, 표·자리가 나면, 새 글이 올라오면)와
// 하루 앱 안의 사용자 자료(mine — 일정·메일함·날씨 등. 예전 '먼저 챙기기'를 여기로 합침, 사용자 결정 2026-12-15: 무엇을 챙길지는 사람마다 하루에게 말로 걸고, 화면은 목록을 보고 끄거나 지우기만).
// 알림 예약(service.mjs)·브리핑(briefing-service.mjs)과 따로 둡니다. 확인하는 일은 server.mjs가 setWatcher로 넣습니다(core/hunbis/watch.mjs).
// 아래 한도는 하루(GPT) 사용량을 지키려는 것: 확인 한 번이 뒤 작업(또는 하루에게 묻기) 한 번이라, 대화에 쓸 몫이 남게 수·간격·기간·하루 횟수를 묶어 둠.

export const WATCH_MAX = 5; // 계정마다 걸어 둘 수 있는 모니터링 수
export const EVERY_MIN = 60; // 확인 간격(분)
export const EVERY_MAX = 24 * 60;
export const EVERY_DEFAULT = 180;
export const DAYS_DEFAULT = 7; // 지켜보는 기간(일). 0 = 끌 때까지
export const DAYS_MAX = 30;
export const WATCH_TASK_MAX = 600;
export const WATCH_NAME_MAX = 30;
export const FAILS_MAX = 3; // 잇따라 이만큼 확인하지 못하면 멈춤
export const DAY_CHECKS = 48; // 계정마다 하루(한국 날짜)에 하는 확인 수
export const LOOKS = ['web', 'mine'];
const LOOK_TEXT = {web: '웹', mine: '내 자료'};
const LAST_MAX = 1500;
const HUNBIS = 'hunbis';
const DAY = 24 * 60 * MINUTE;
const KST = 9 * 60 * MINUTE;

const tidy = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const short = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
export function everyText(minutes) {
  if (minutes === EVERY_MAX) return '하루에 한 번';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours ? `${hours}시간` : ''}${hours && rest ? ' ' : ''}${rest ? `${rest}분` : ''}마다`;
}
const dateText = at => { const d = new Date(at + KST); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`; };
const STATE_TEXT = {alerted: '알리고 꺼졌어요', login: '로그인이 필요해 멈췄어요', failed: '확인하지 못해 멈췄어요'};

function whole(value, min, max, what) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new ApiError(400, what);
  return n;
}
const everyOf = value => whole(value, EVERY_MIN, EVERY_MAX, `확인 간격은 ${EVERY_MIN}분(1시간)부터 ${EVERY_MAX}분(하루)까지 정할 수 있어요.`);
const daysOf = value => whole(value, 0, DAYS_MAX, `지켜보는 기간은 1일부터 ${DAYS_MAX}일까지 정할 수 있어요(0이면 끌 때까지).`);
function taskOf(value) {
  const task = tidy(value);
  if (!task) throw new ApiError(400, '무엇을 확인하고 어떤 때 알릴지 적어 주세요.');
  if (task.length > WATCH_TASK_MAX) throw new ApiError(400, `모니터링 내용은 ${WATCH_TASK_MAX}자까지예요.`);
  return task;
}
function lookOf(value) {
  if (!LOOKS.includes(value)) throw new ApiError(400, 'look은 web(웹사이트)이나 mine(하루 앱 안의 내 자료) 중 하나예요.');
  return value;
}
// 'HH:MM'(한국 시간) → 지금 이후 처음 오는 그 시각
function clockAt(value, t) {
  const found = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value).trim());
  if (!found) throw new ApiError(400, '시각은 HH:MM(24시간, 한국 시간)으로 적어 주세요.');
  const at = Math.floor((t + KST) / DAY) * DAY - KST + (Number(found[1]) * 60 + Number(found[2])) * MINUTE;
  return at > t ? at : at + DAY;
}
// 다음 확인 때: 정해 둔 때에서 간격만큼씩 넘겨 지금 뒤로 (때가 밀리지 않게 — 매일 8시는 계속 8시)
function after(nextAt, intervalMin, t) {
  if (nextAt > t) return nextAt;
  const step = intervalMin * MINUTE;
  return nextAt + (Math.floor((t - nextAt) / step) + 1) * step;
}

export function createWatchService({store, accounts, notify, now = () => Date.now(), log = console, paused = () => false}) {
  let watcher = null; // 확인하는 함수
  const working = new Set();
  const busy = new Set(); // 확인하는 중인 모니터링 id
  const spent = new Map(); // userId → {day, count} : 오늘 한 확인 수 (서버 메모리)

  const allowed = account => Boolean(watcher && account) && canUse(account, FEATURE) && canUse(account, HUNBIS);
  function check(account) {
    if (!allowed(account)) throw new ApiError(403, '모니터링은 하루(AI 비서)를 쓰는 계정만 걸 수 있어요.');
  }
  const view = (item, t) => ({
    id: item.id, name: item.name, task: item.task, look: item.look, lookText: LOOK_TEXT[item.look] || LOOK_TEXT.web,
    every: everyText(item.intervalMin), everyMinutes: item.intervalMin, until: item.untilAt ? dateText(item.untilAt) : '', untilAt: item.untilAt,
    enabled: item.enabled, keep: item.keep, ...(item.enabled ? {next: whenText(item.soon ? t : Math.max(item.nextAt, t), t)} : {}),
    ...(!item.enabled && STATE_TEXT[item.state] ? {state: item.state, stateText: STATE_TEXT[item.state]} : {}),
    ...(item.lastAt ? {lastAt: item.lastAt, last: short(item.lastText, 160)} : {}), ...(item.alertedAt ? {alertedAt: item.alertedAt} : {}),
  });
  function own(account, id) {
    const item = store.get(String(id || ''), account.id);
    if (!item) throw new ApiError(404, '그 모니터링을 찾지 못했어요.');
    return item;
  }
  // 오늘 확인을 한 번 더 해도 되는지 (되면 셈)
  function spend(userId, t) {
    const day = Math.floor((t + KST) / DAY);
    const mine = spent.get(userId);
    if (!mine || mine.day !== day) { spent.set(userId, {day, count: 1}); return true; }
    if (mine.count >= DAY_CHECKS) return false;
    mine.count += 1;
    return true;
  }

  // 확인 한 번: 알릴 일이면 watcher가 대화에 올리고 알림까지 보냄. 여기서는 결과를 적고, 알렸으면(계속 보기가 아니면) 끔
  async function run(item) {
    const account = accounts.get(item.userId);
    let result;
    try {
      result = await watcher({account, id: item.id, name: item.name, task: item.task, look: item.look, last: item.lastText, lastAt: item.lastAt, keep: item.keep, conversationId: item.conversationId});
    } catch (error) {
      log.error?.(`모니터링 확인 실패: ${error.message}`);
      result = {ok: false};
    }
    const fresh = store.get(item.id, item.userId);
    if (!fresh) return; // 확인하는 동안 지워짐
    if (result.conversationId && result.conversationId !== fresh.conversationId) store.setConversation(item.id, result.conversationId);
    if (!result.ok) {
      // 하루(모델)가 아예 답하지 못한 것(사용 한도·연결 끊김 등)은 이 모니터링의 잘못이 아니라 세지 않고 다음 때로 (2026-12-16: GPT 한도로 3번 실패해 멀쩡한 모니터링이 멈췄음)
      if (result.model) { log.log?.('모니터링: 하루가 답하지 못해 다음 때로 넘김'); return; }
      store.checked(item.id, {ok: false});
      if (fresh.fails + 1 < FAILS_MAX || !fresh.enabled) return;
      store.stop(item.id, 'failed');
      await notify(item.userId, {
        title: short(`모니터링을 멈췄어요 · ${item.name}`, 60), body: `${FAILS_MAX}번 잇따라 확인하지 못했어요. 예약 › 모니터링에서 다시 켤 수 있어요.`,
        url: '/schedule/watch/', tag: `watch-${item.id}-${now()}`,
      });
      return;
    }
    if (result.login) { store.stop(item.id, 'login'); return; }
    store.checked(item.id, {ok: true, at: now(), text: short(String(result.text || ''), LAST_MAX)});
    if (!result.alert) return;
    store.alerted(item.id, now());
    if (!fresh.keep) store.stop(item.id, 'alerted');
  }

  return {
    // watch({account, id, name, task, look, last, lastAt, keep, conversationId}) → {ok, alert?, login?, text?, conversationId?, model?}
    // model: 하루(모델)가 아예 답하지 못해 실패함 — 실패로 세지 않음
    setWatcher(fn) { watcher = fn; },
    settled: () => Promise.all([...working]),

    list(account) {
      const t = now();
      const ok = allowed(account);
      return {allowed: ok, items: ok ? store.listOf(account.id).map(item => view(item, t)) : [],
        limits: {count: WATCH_MAX, everyMin: EVERY_MIN, everyMax: EVERY_MAX, days: DAYS_MAX}, ...(paused(account.id) ? {paused: true} : {})};
    },

    // {task, look?, name?, everyMinutes?, days?, time?, repeat?} — time(HH:MM)이 없으면 걸자마자 한 번 확인(지금 상태를 알아 둠), 있으면 그 시각부터. conversationId: 걸어 둔 대화
    create(account, input = {}, {conversationId = null} = {}) {
      check(account);
      const t = now();
      const given = key => input[key] !== undefined && input[key] !== null && input[key] !== '';
      const task = taskOf(input.task);
      const look = given('look') ? lookOf(input.look) : 'web';
      const intervalMin = given('everyMinutes') ? everyOf(input.everyMinutes) : EVERY_DEFAULT;
      const days = given('days') ? daysOf(input.days) : DAYS_DEFAULT;
      const nextAt = given('time') ? clockAt(input.time, t) : t;
      if (store.listOf(account.id).length >= WATCH_MAX) throw new ApiError(400, `모니터링은 ${WATCH_MAX}개까지 걸어 둘 수 있어요. 안 쓰는 것을 지워 주세요.`);
      const id = store.create({userId: account.id, name: short(tidy(input.name), WATCH_NAME_MAX) || short(task, WATCH_NAME_MAX), task, look, intervalMin,
        nextAt, untilAt: days ? t + days * DAY : 0, keep: input.repeat === true, conversationId, now: t});
      return view(store.get(id, account.id), t);
    },

    // 고치기: 준 것만 바꿈 (days를 주면 기간을 지금부터 다시 셈). 고치면 켜지고 곧 한 번 확인함(time을 주면 그 시각부터)
    // 단 목표를 이뤄(알리고) 꺼진 모니터링은 고쳐도 꺼진 채로 둠 — 다시 지켜보려면 setEnabled로 분명히 켬 (2026-12-16: 인증 완료 메일을 알려 꺼진 뒤 '2시간마다로 바꿔'에 다시 켜져 계속 돌았음)
    update(account, input = {}) {
      check(account);
      const item = own(account, input.id);
      const t = now();
      const reached = !item.enabled && item.state === 'alerted';
      const given = key => input[key] !== undefined && input[key] !== null && input[key] !== '';
      const days = given('days') ? daysOf(input.days) : null;
      const untilAt = days === null ? item.untilAt : days ? t + days * DAY : 0;
      if (untilAt && untilAt <= t) throw new ApiError(400, '기간이 끝난 모니터링이에요. 며칠 더 지켜볼지(days)도 같이 정해 주세요.');
      const intervalMin = given('everyMinutes') ? everyOf(input.everyMinutes) : item.intervalMin;
      store.update(item.id, account.id, {
        name: given('name') ? short(tidy(input.name), WATCH_NAME_MAX) || item.name : item.name,
        task: given('task') ? taskOf(input.task) : item.task,
        look: given('look') ? lookOf(input.look) : item.look,
        intervalMin, nextAt: given('time') ? clockAt(input.time, t) : after(item.nextAt, intervalMin, t), soon: !given('time') && !reached,
        untilAt, keep: given('repeat') ? input.repeat === true : item.keep,
        enabled: !reached, state: reached ? 'alerted' : '',
      });
      return view(store.get(item.id, account.id), t);
    },

    // 켜고 끄기. 다시 켜면 곧 한 번 확인함 (정해 둔 때는 그대로)
    setEnabled(account, {id, enabled} = {}) {
      check(account);
      const item = own(account, id);
      const t = now();
      if (enabled && item.untilAt && item.untilAt <= t) throw new ApiError(400, '기간이 끝난 모니터링이에요.');
      store.setEnabled(item.id, account.id, Boolean(enabled), enabled ? after(item.nextAt, item.intervalMin, t) : item.nextAt, Boolean(enabled));
      return view(store.get(item.id, account.id), t);
    },

    // 권한이 꺼진 뒤에도 자기 것은 지울 수 있음
    remove(account, {id} = {}) {
      const item = own(account, id);
      store.remove(item.id);
      return {ok: true, name: item.name};
    },

    // 때가 된 모니터링의 확인을 시작하고 다음 때로 넘김. 기간이 끝난 것은 지우고 알림. 시작한 수를 돌려줌
    async tick() {
      const t = now();
      for (const item of store.expired(t)) {
        store.remove(item.id);
        if (!item.enabled || !allowed(accounts.get(item.userId)) || paused(item.userId)) continue;
        try {
          await notify(item.userId, {
            title: short(`모니터링이 끝났어요 · ${item.name}`, 60),
            body: item.alertedAt ? '정한 기간이 지나 모니터링을 끝냈어요.' : '정한 기간 동안 알릴 일이 없었어요. 더 지켜보려면 하루에게 다시 말씀해 주세요.',
            url: '/schedule/watch/', tag: `watch-${item.id}-${t}`,
          });
        } catch (error) { log.error?.(`모니터링 알림 실패: ${error.message}`); }
      }
      let started = 0;
      for (const item of store.due(t)) {
        store.setNext(item.id, after(item.nextAt, item.intervalMin, t)); // 먼저 넘겨 두어 같은 확인이 되풀이되지 않게
        // 전부 멈춤·권한 없음·오늘 횟수를 다 씀·앞 확인이 아직 안 끝남 → 이번은 건너뜀
        if (busy.has(item.id) || !allowed(accounts.get(item.userId)) || paused(item.userId) || !spend(item.userId, t)) continue;
        started += 1;
        busy.add(item.id);
        const work = run(item).catch(error => log.error?.(`모니터링 실패: ${error.message}`)).finally(() => { busy.delete(item.id); working.delete(work); });
        working.add(work);
      }
      return started;
    },
  };
}
