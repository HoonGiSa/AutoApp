import {canUse, HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';
// 때 계산(반복·한국 시간)은 예약 기능과 같은 규칙을 씀 (계산 함수만 가져옴)
import {CATCH_UP_MS, CHECK_MS, MINUTE, plan, repeatText, TEXT_MAX, whenText} from '../../modules/schedule/service.mjs';
import {dateOfDay, dayOf, dayOfDate, isDate, weekdayOf} from '../../modules/calendar/recur.mjs';
import {summarize} from './mini-data.mjs';
import {personId} from './mini-share.mjs';

// 미니앱 알림 두 가지. AI를 거치지 않고 하루 서버가 보냄. 사람마다 앱마다 따로 끌 수 있음(mini_quiet).
// ① 같이 쓰는 사람이 내용을 바꿨을 때: 바뀐 항목을 견줘 '누가 무엇을 넣었어요'로 바로(사용자 결정 2026-12-24), 이미 화면으로 본 사람에게는 안 보냄.
//    여럿이 함께 적는 내용(앱의 together)만 — 물 마시기처럼 각자 자기 기록을 쓰는 앱은 서로의 변경을 알리지 않음.
// ② 앱이 정해 둔 때: 앱 코드가 haru.alarms.set(목록)으로 맡김. each로 '이 목록의 항목마다 적힌 시각에'라고 맡기면 내용이 바뀔 때(하루가 말로 바꿔도) 때도 따라감. '오늘 덜 했을 때만' 같은 조건과 남은 수는 울리는 순간에 서버가 계산.

export const ALARMS_MAX = 20;            // 한 앱에서 한 사람(또는 모두의 것)
const EACH_MAX = 60;                     // each 하나가 풀리는 항목 수
const NEVER = Date.parse('2999-01-01T00:00:00Z'); // 지금은 울릴 것이 없음
const QUIET_MS = 5000;                   // 바로 보내되 잇달아 누른 것만 묶음. 열어 둔 화면이 새 내용을 받아 가는 간격(4초)보다 길어야 '이미 봤는지'를 앎
const WAIT_MAX_MS = 20 * 1000;           // 계속 바뀌어도 이만큼 지나면 보냄

// ── ① 무엇이 바뀌었나 ─────────────────────────
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const idOf = item => (isObject(item) && ['string', 'number'].includes(typeof item.id) ? String(item.id) : null);
const LABELS = ['title', 'name', 'text', 'label', 'item', 'content', 'what', 'memo', 'note', 'place', 'menu', 'question', 'category'];
// 항목을 부를 이름: 흔한 이름 칸 먼저, 없으면 끝이 Title·Name인 칸
function labelOf(item) {
  const good = value => typeof value === 'string' && value.trim() && !value.startsWith('data:');
  const key = isObject(item) && (LABELS.find(name => good(item[name])) || Object.keys(item).find(name => /(title|name|text)$/i.test(name) && good(item[name])));
  // 이름이 없는 날마다의 기록(스티커·습관)은 날짜로
  const day = !key && isObject(item) && Object.values(item).find(value => typeof value === 'string' && isDate(value.slice(0, 10)));
  const text = key ? item[key].replace(/\s+/g, ' ').trim() : day ? `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일 기록` : '';
  return text.length > 20 ? `${text.slice(0, 19)}…` : text;
}
// 두 내용의 다른 점 [{key, kind: add|edit|check|uncheck|remove, label}] (목록 항목은 id로 견줌, 그 밖은 '그 밖의 내용')
export function changesOf(before, after) {
  const out = [];
  const walk = (a, b, path) => {
    if (same(a, b)) return;
    const [from, to] = [a, b].map(value => (Array.isArray(value) ? value : value === undefined || value === null ? [] : null));
    if (from && to && (Array.isArray(a) || Array.isArray(b)) && [...from, ...to].every(item => idOf(item) !== null)) {
      const old = new Map(from.map(item => [idOf(item), item]));
      const now = new Map(to.map(item => [idOf(item), item]));
      for (const [id, item] of now) {
        if (!old.has(id)) { out.push({key: `${path}/${id}`, kind: 'add', label: labelOf(item)}); continue; }
        const was = old.get(id);
        if (same(was, item)) continue;
        const keys = [...new Set([...Object.keys(was), ...Object.keys(item)])].filter(key => !same(was[key], item[key]));
        const flag = keys.find(key => typeof item[key] === 'boolean' && typeof (was[key] ?? false) === 'boolean');
        out.push({key: `${path}/${id}`, kind: flag ? (item[flag] ? 'check' : 'uncheck') : 'edit', label: labelOf(item)});
      }
      for (const [id, item] of old) if (!now.has(id)) out.push({key: `${path}/${id}`, kind: 'remove', label: labelOf(item)});
      return;
    }
    if (isObject(b) && (isObject(a) || a === null || a === undefined)) { for (const key of new Set([...Object.keys(a || {}), ...Object.keys(b)])) walk(a?.[key], b[key], `${path}/${key}`); return; }
    out.push({key: path, kind: 'other', label: ''});
  };
  walk(before, after, '');
  return out;
}
// 여럿이 함께 적는 내용의 이름들 (null: 전부). 표시가 없는 옛 앱은 기록마다 주인(personId)을 두면 각자 쓰는 앱으로 봄
export const togetherOf = app => (Array.isArray(app.together) ? app.together : /\bpersonId\b/.test(app.html || '') ? [] : null);
// 잇달아 바뀐 것을 하나로: 넣었다 지운 것은 없던 일, 넣고 고친 것은 넣은 것
export function joinChanges(old, fresh) {
  const all = new Map(old.map(one => [one.key, one]));
  for (const one of fresh) {
    const was = all.get(one.key);
    all.delete(one.key);
    if (was?.kind === 'add') { if (one.kind !== 'remove') all.set(one.key, {...one, kind: 'add'}); continue; }
    if ((was?.kind === 'check' && one.kind === 'uncheck') || (was?.kind === 'uncheck' && one.kind === 'check')) continue;
    all.set(one.key, was?.kind === 'remove' && one.kind === 'add' ? {...one, kind: 'edit'} : one);
  }
  return [...all.values()];
}
const objectOf = word => { const code = word.replace(/[^가-힣\w]+$/u, '').charCodeAt(word.replace(/[^가-힣\w]+$/u, '').length - 1); return code >= 0xac00 && code <= 0xd7a3 ? ((code - 0xac00) % 28 ? '을' : '를') : '을(를)'; };
const SAY = {add: '넣었어요', check: '체크했어요', uncheck: '체크를 풀었어요', edit: '고쳤어요', remove: '지웠어요'};
export function sayChanges(list) {
  const lines = Object.entries(SAY).flatMap(([kind, verb]) => {
    const group = list.filter(one => one.kind === kind);
    if (!group.length) return [];
    const names = [...new Set(group.map(one => one.label).filter(Boolean))].slice(0, 3);
    if (!names.length) return [`${group.length}개를 ${verb}`];
    const rest = group.length - names.length;
    const what = names.map(name => `'${name}'`).join(', ');
    const [mark, tail] = kind === 'uncheck' ? ['의', verb] : [objectOf(names.at(-1)), verb];
    return [rest > 0 ? `${what} 외 ${rest}개${kind === 'uncheck' ? '의' : '를'} ${tail}` : `${what}${mark} ${tail}`];
  });
  return lines.length ? lines.join('. ') : '내용을 바꿨어요';
}

// ── ② 앱이 맡기는 알림 ─────────────────────────
const WITHIN = {
  today: day => [day, day], month: day => { const date = dateOfDay(day); return [dayOfDate(`${date.slice(0, 7)}-01`), day]; },
  week: day => [day - ((weekdayOf(day) + 6) % 7), day], // 월요일부터
};
const bad = text => { throw new ApiError(400, `haru.alarms.set: ${text}`); };
// 앱이 넘긴 알림 하나 → 다듬은 것 (틀리면 만드는 비서가 알아보게 자세한 오류)
function cleanOne(given, where) {
  if (!isObject(given)) bad(`${where}이 객체가 아니에요.`);
  const text = String(given.text ?? '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > TEXT_MAX) bad(`${where}의 text는 1~${TEXT_MAX}자로 적어 주세요.`);
  const out = {text, time: String(given.time ?? '')};
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(out.time)) bad(`${where}의 time은 'HH:MM'(24시간)으로 적어 주세요.`);
  if (given.date !== undefined && given.date !== null) { if (!isDate(given.date)) bad(`${where}의 date는 'YYYY-MM-DD'로 적어 주세요.`); out.date = given.date; }
  const days = given.days?.length ? given.days : null;
  if (days && !(Array.isArray(days) && days.every(day => Number.isInteger(day) && day >= 0 && day <= 6))) bad(`${where}의 days는 요일 번호(0 일 ~ 6 토) 목록이에요.`);
  const repeat = given.repeat && given.repeat !== 'none' ? given.repeat : days ? 'weekly' : null;
  if (repeat && !['daily', 'weekdays', 'weekly', 'monthly'].includes(repeat)) bad(`${where}의 repeat는 daily·weekdays·weekly·monthly 가운데 하나예요.`);
  if (repeat === 'monthly' && !out.date) bad(`${where}: monthly는 처음 울릴 날(date)도 적어 주세요.`);
  if (repeat === 'weekly' && !days && !out.date) bad(`${where}: weekly는 요일(days)도 적어 주세요.`);
  if (!repeat && !out.date) bad(`${where}: 한 번만 울리려면 date를, 되풀이하려면 repeat를 적어 주세요.`);
  if (repeat) out.repeat = repeat;
  if (days) out.days = [...new Set(days)].sort();
  if (given.to !== undefined && given.to !== null && given.to !== '') {
    const to = [given.to].flat().filter(Boolean).map(String);
    if (to.length > 20 || to.some(id => !/^[0-9a-z]{4,20}$/.test(id))) bad(`${where}의 to는 haru.people()의 id(또는 그 목록)예요.`);
    if (to.length) out.to = to;
  }
  if (given.when !== undefined && given.when !== null) {
    const {list, value, where: only, within = 'today', below, atLeast} = given.when;
    if (!Array.isArray(list) || !list.length || !list.every(step => typeof step === 'string')) bad(`${where}의 when.list는 목록이 있는 자리예요(예: ['cups']).`);
    if (within !== 'all' && !Object.hasOwn(WITHIN, within)) bad(`${where}의 when.within은 today·week·month·all 가운데 하나예요.`);
    if (below === undefined && atLeast === undefined) bad(`${where}의 when에는 below(이보다 적을 때) 또는 atLeast(이만큼 이상일 때)를 적어 주세요.`);
    for (const limit of [below, atLeast]) if (limit !== undefined && !Number.isFinite(limit)) bad(`${where}의 below·atLeast는 숫자예요.`);
    out.when = {list, ...(value ? {value: String(value)} : {}), ...(isObject(only) ? {where: only} : {}), within, ...(below !== undefined ? {below} : {}), ...(atLeast !== undefined ? {atLeast} : {})};
  }
  if (JSON.stringify(out).length > 1500) bad(`${where}이 너무 길어요.`);
  return out;
}
// each가 있는 규칙: 글·시각 등에 든 {칸 이름}은 목록의 항목마다 그 항목의 값으로 채움 (통째로 '{days}'이면 값 그대로)
const pick = (item, name) => name.split('.').reduce((at, key) => (isObject(at) && Object.hasOwn(at, key) ? at[key] : undefined), item);
const HOLE = /\{([\w가-힣.]+)\}/g;
const fill = (value, item) => {
  if (Array.isArray(value)) return value.map(one => fill(one, item));
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, fill(one, item)]));
  if (typeof value !== 'string') return value;
  const whole = /^\{([\w가-힣.]+)\}$/.exec(value);
  if (whole && !['count', 'left'].includes(whole[1])) return pick(item, whole[1]);
  return value.replace(HOLE, (hole, name) => (['count', 'left'].includes(name) ? hole : String(pick(item, name) ?? '')));
};
function cleanAlarm(given, i) {
  const where = `${i + 1}번째 알림`;
  if (!isObject(given) || given.each === undefined || given.each === null) return cleanOne(given, where);
  const {each, only} = given;
  if (!Array.isArray(each) || !each.length || !each.every(step => typeof step === 'string')) bad(`${where}의 each는 목록이 있는 자리예요(예: ['medicines']).`);
  if (only !== undefined && only !== null && !isObject(only)) bad(`${where}의 only는 {칸: 값}이에요(예: {enabled: true}).`);
  if (typeof given.text !== 'string' || !given.text.trim() || given.text.length > TEXT_MAX) bad(`${where}의 text는 1~${TEXT_MAX}자로 적어 주세요.`);
  if (typeof given.time !== 'string' || !/^(\{[\w가-힣.]+\}|([01]?\d|2[0-3]):[0-5]\d)$/.test(given.time)) bad(`${where}의 time은 '{칸 이름}'이나 'HH:MM'이에요.`);
  if (!given.repeat && !given.days && !given.date) bad(`${where}: 한 번만 울리려면 date를, 되풀이하려면 repeat나 days를 적어 주세요.`);
  const out = Object.fromEntries(['text', 'each', 'only', 'time', 'date', 'repeat', 'days', 'to', 'when'].filter(key => given[key] !== undefined && given[key] !== null).map(key => [key, given[key]]));
  if (JSON.stringify(out).length > 1500) bad(`${where}이 너무 길어요.`);
  return out;
}
// 맡긴 알림 → 지금 내용으로 풀어낸 하나하나. 시각이 비었거나 틀린 항목은 빼고 wrong에 까닭을 남김
export function expandAlarm(spec, data) {
  if (!spec.each) return {items: [spec], wrong: []};
  let list = data;
  for (const step of spec.each) list = isObject(list) && Object.hasOwn(list, step) ? list[step] : undefined;
  const {each, only = {}, ...rest} = spec;
  const items = [];
  const wrong = [];
  for (const item of (Array.isArray(list) ? list : []).filter(isObject).filter(one => Object.entries(only).every(([key, wanted]) => String(pick(one, key)) === String(wanted))).slice(0, EACH_MAX)) {
    try { items.push(cleanOne(fill(rest, item), `'${each.join('.')}' 항목의 알림`)); } catch (error) { wrong.push(error.message); }
  }
  return {items, wrong};
}
export function cleanAlarms(list) {
  if (!Array.isArray(list)) bad('알림 목록(배열)을 넘겨 주세요. 모두 없애려면 [].');
  if (list.length > ALARMS_MAX) bad(`알림은 ${ALARMS_MAX}개까지예요.`);
  return list.map(cleanAlarm);
}
// 조건과 빈칸 채우기 → 보낼 글 (조건에 안 맞으면 null). at: 울리기로 한 때
export function fillAlarm(spec, data, at) {
  if (!spec.when) return spec.text;
  const {list, value, where, within, below, atLeast} = spec.when;
  const [from, to] = within === 'all' ? [] : WITHIN[within](dayOf(at)).map(dateOfDay);
  let got = 0;
  try { const sum = summarize(data, {list, value, where, from, to}); got = value ? sum.total : sum.count; } catch { /* 아직 적은 것이 없음 → 0 */ }
  if ((below !== undefined && got >= below) || (atLeast !== undefined && got < atLeast)) return null;
  const say = number => Number(number.toFixed(2)).toLocaleString('ko-KR');
  return spec.text.replaceAll('{count}', say(got)).replaceAll('{left}', say(Math.max(0, (below ?? atLeast) - got)));
}

// people(app): 함께 쓰는 사람들의 계정 ID(만든 사람 먼저) · devices(userId): 알림을 켠 기기 수 · paused(userId): 예약 전부 멈춤
export function createMiniNotices({store, accounts, notify = null, people, nameOf, devices = () => 1, paused = () => false, now = Date.now, log = console.log}) {
  const waiting = new Map(); // '<앱> <받을 사람>' → {appId, userId, first, last, rev, by: Map(누가 → 바뀐 것)}  (서버를 다시 켜면 사라짐 — 패널의 파란 점은 남음)
  const seen = new Map();    // '<앱> <사람>' → 화면으로 마지막에 본 rev
  const urlOf = id => `/hunbis/mini/?app=${id}`;
  const usable = userId => { const account = accounts.get(userId); return Boolean(account && account.status === 'active' && canUse(account, HUNBIS)); };
  const send = (userId, message) => Promise.resolve(notify?.(userId, message)).catch(error => log(`미니앱 알림 실패: ${error.message}`));
  const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

  // 내용이 바뀜: 바꾼 사람 말고 함께 쓰는 사람에게 모아 둠 (app: 바뀌기 전 모습)
  function changed(byId, app, after, rev) {
    const others = people(app).filter(userId => userId !== byId);
    const names = togetherOf(app);
    if (!others.length || names?.length === 0) return;
    const fresh = changesOf(app.data, after).filter(one => !names || names.includes(one.key.split('/')[1]));
    if (!fresh.length) return;
    const t = now();
    for (const userId of others) {
      const key = `${app.id} ${userId}`;
      const one = waiting.get(key) || {appId: app.id, userId, first: t, by: new Map()};
      one.by.set(byId, joinChanges(one.by.get(byId) || [], fresh));
      Object.assign(one, {last: t, rev});
      waiting.set(key, one);
    }
    flushSoon();
  }
  // 20초마다 보는 확인을 기다리지 않고 보냄
  let flushing = null;
  function flushSoon() {
    if (flushing || !waiting.size) return;
    flushing = setTimeout(() => { flushing = null; try { flush(now()); } catch (error) { log(`미니앱 알림 실패: ${error.message}`); } flushSoon(); }, 1000);
    flushing.unref?.();
  }
  function saw(appId, userId, rev) {
    const key = `${appId} ${userId}`;
    seen.set(key, rev);
    if (waiting.get(key)?.rev <= rev) { waiting.delete(key); log('미니앱 바뀜 알림: 안 보냄(받을 사람이 화면으로 봄)'); } // 화면으로 봤으니 알릴 것이 없음
  }
  function flush(t) {
    for (const [key, one] of waiting) {
      if (t - one.last < QUIET_MS && t - one.first < WAIT_MAX_MS) continue;
      waiting.delete(key);
      const app = store.get(one.appId, one.userId); // 그사이 지웠거나 나갔으면 없음
      if (!app || !usable(one.userId) || store.quiet(app.id, one.userId).changes) continue;
      const lines = [...one.by].filter(([, list]) => list.length).map(([byId, list]) => `${nameOf(byId)}님이 ${sayChanges(list)}`);
      if (!lines.length) { log('미니앱 바뀜 알림: 안 보냄(바꿨다가 되돌려 달라진 것이 없음)'); continue; }
      log('미니앱 바뀜 알림: 보냄'); // 앱 이름·내용은 안 남김
      send(one.userId, {title: `${app.emoji ? `${app.emoji} ` : ''}${app.name}`, body: cut(lines.join('\n'), 200), url: urlOf(app.id), tag: `haru-mini-change-${app.id}-${t}`});
    }
  }

  // 다음에 울릴 때와 그때 울릴 것들 (때 계산은 내용이 바뀔 때마다 처음부터 다시)
  const timesOf = (spec, data, after) => expandAlarm(spec, data).items.flatMap(item => { try { return [{item, ...plan(item, after)}]; } catch { return []; } }); // 이미 지난 한 번짜리는 plan이 거절
  const nextOf = (spec, data, after) => Math.min(NEVER, ...timesOf(spec, data, after).map(one => one.nextAt));

  // 앱이 맡긴 알림을 통째로 바꿈(없어진 것은 지움). 같은 것을 다시 맡기면 때를 그대로 둠. everyone: 함께 쓰는 모두의 것
  function setAlarms(account, app, {items, everyone = false}) {
    const specs = [...new Set(cleanAlarms(items).map(spec => JSON.stringify(spec)))];
    const owner = everyone === true ? null : account.id;
    const t = now();
    for (const spec of specs.map(text => JSON.parse(text))) if (!spec.each && spec.date && dayOfDate(spec.date) > dayOf(t)) plan(spec, t); // 1년 넘게 먼 날은 여기서 거절
    const old = store.alarms(app.id, owner);
    for (const one of old) if (!specs.includes(one.spec)) store.removeAlarm(one.id);
    for (const text of specs) {
      if (old.some(one => one.spec === text)) continue;
      const spec = JSON.parse(text);
      const nextAt = nextOf(spec, app.data, t);
      if (nextAt < NEVER || spec.each) store.addAlarm({appId: app.id, userId: owner, spec: text, nextAt}); // 이미 지난 한 번짜리(울린 뒤 다시 맡긴 것)는 안 넣음
    }
    return stateFor(account, app, owner);
  }
  // 내용이 바뀌었거나 앱이 바뀜 → 다음에 울릴 때를 다시 계산. 막 울릴 때가 된 것은 그대로 두어 놓치지 않게
  function refresh(app) {
    const t = now();
    for (const one of store.alarmsOf(app.id)) {
      if (one.nextAt <= t) continue;
      const nextAt = nextOf(JSON.parse(one.spec), app.data, t);
      if (nextAt !== one.nextAt) store.advanceAlarm(one.id, nextAt);
    }
  }
  const soon = (app, owner) => { const [first] = store.alarms(app.id, owner); return first && first.nextAt < NEVER ? whenText(first.nextAt, now()) : null; };
  const stateFor = (account, app, owner) => ({count: store.alarms(app.id, owner).length, on: devices(account.id) > 0 && !store.quiet(app.id, account.id).alarms && !paused(account.id), next: soon(app, owner)});
  const getAlarms = (account, app, everyone) => ({...stateFor(account, app, everyone ? null : account.id), items: store.alarms(app.id, everyone ? null : account.id).map(one => JSON.parse(one.spec))});

  async function ring(t) {
    const jobs = [];
    for (const one of store.dueAlarms(t)) {
      const spec = JSON.parse(one.spec);
      const app = store.find(one.appId);
      const nextAt = nextOf(spec, app.data, t);
      if (nextAt < NEVER || spec.each) store.advanceAlarm(one.id, nextAt); else store.removeAlarm(one.id); // 먼저 넘겨 되풀이해 울리지 않게
      // 확인하는 사이(20초)에 때가 된 것 모두
      for (const {item, nextAt: at} of timesOf(spec, app.data, one.nextAt - 1)) {
        if (at > t || t - at > CATCH_UP_MS) continue;
        const text = fillAlarm(item, app.data, at);
        if (!text) continue;
        for (const userId of people(app).filter(id => (!one.userId || id === one.userId) && (!item.to || item.to.includes(personId(id))))) {
          if (!usable(userId) || paused(userId) || store.quiet(app.id, userId).alarms) continue;
          jobs.push(send(userId, {title: cut(text, 60), body: `${app.emoji ? `${app.emoji} ` : ''}${app.name}${text.length > 60 ? ` · ${cut(text, 200)}` : ''}`, url: urlOf(app.id), tag: `haru-mini-alarm-${one.id}-${at}-${jobs.length}`}));
        }
      }
    }
    await Promise.all(jobs);
    if (jobs.length) log(`미니앱 정한 때 알림: ${jobs.length}건 보냄`);
    return jobs.length;
  }
  async function tick() { const t = now(); flush(t); return ring(t); }

  // 메뉴의 '알림' 칸
  function stateOf(account, app) {
    const quiet = store.quiet(app.id, account.id);
    const t = now();
    const mine = personId(account.id);
    const list = [null, account.id].flatMap(owner => store.alarms(app.id, owner)).flatMap(one => timesOf(JSON.parse(one.spec), app.data, t).map(time => ({...time, everyone: !one.userId})))
      .filter(({item}) => !item.to || item.to.includes(mine)).sort((a, b) => a.nextAt - b.nextAt);
    return {together: togetherOf(app)?.length !== 0, changes: !quiet.changes, alarms: !quiet.alarms, devices: devices(account.id), paused: paused(account.id),
      list: list.map(({item, repeat, nextAt, everyone}) => ({text: item.text.replaceAll('{count}', '○').replaceAll('{left}', '○'), when: repeat ? repeatText(repeat) : whenText(nextAt, t), everyone: everyone && !item.to}))};
  }
  function setQuiet(account, app, {changes, alarms}) {
    const quiet = store.quiet(app.id, account.id);
    store.setQuiet(app.id, account.id, {changes: typeof changes === 'boolean' ? !changes : quiet.changes, alarms: typeof alarms === 'boolean' ? !alarms : quiet.alarms});
    return stateOf(account, app);
  }

  let timer = null;
  return {
    changed, saw, refresh, setAlarms, getAlarms, stateOf, setQuiet, tick,
    start() { if (!timer) { timer = setInterval(() => tick().catch(error => log(`미니앱 알림 확인 실패: ${error.message}`)), CHECK_MS); timer.unref?.(); } },
  };
}
