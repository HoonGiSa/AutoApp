import {randomBytes} from 'node:crypto';
import {ApiError} from '../errors.mjs';

// 미니앱이 저장한 내용(JSON) 다루기: ① 동시에 바뀐 것 합치기 ② 하루가 내용의 일부만 고치기

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const BANNED = new Set(['__proto__', 'constructor', 'prototype']);
const idOf = item => (isObject(item) && (typeof item.id === 'string' || typeof item.id === 'number') ? String(item.id) : null);
const keyed = list => Array.isArray(list) && new Set(list.map(idOf)).size === list.length && list.every(item => idOf(item) !== null);

// 셋을 견줘 합침: base = 이 화면이 마지막으로 받은 내용, mine = 이 화면이 저장하려는 내용, theirs = 그사이 바뀌어 지금 저장돼 있는 내용
// (하루가 말로 넣은 것과 화면에서 누른 것이 서로를 지우지 않게). 같은 곳을 둘 다 바꿨으면 지금 저장하는 쪽(mine).
// 목록은 항목마다 id가 있으면 항목별로 합침. id가 없으면 통째로 mine.
export function merge(base, mine, theirs) {
  if (same(theirs, base) || same(mine, theirs)) return mine;
  if (same(mine, base)) return theirs;
  if (isObject(mine) && isObject(theirs)) {
    const from = isObject(base) ? base : {};
    const out = {};
    for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      if (BANNED.has(key)) continue;
      const [b, m, t] = [from, mine, theirs].map(side => (Object.hasOwn(side, key) ? side[key] : undefined));
      const value = m === undefined ? (same(t, b) ? undefined : t) : t === undefined ? (same(m, b) ? undefined : m) : merge(b, m, t);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  if (keyed(mine) && keyed(theirs) && (base === undefined || base === null || keyed(base))) {
    const maps = [base || [], mine, theirs].map(list => new Map(list.map(item => [idOf(item), item])));
    const [b, m, t] = maps;
    const out = [];
    for (const [id, item] of m) {
      if (t.has(id)) out.push(merge(b.get(id), item, t.get(id)));
      else if (!b.has(id) || !same(item, b.get(id))) out.push(item); // 저쪽이 지웠어도 이쪽이 고친 것은 남김
    }
    // 저쪽에서 새로 생긴 항목: 저쪽에서 맨 앞에 있었으면 앞에, 아니면 뒤에
    const added = theirs.filter(item => !m.has(idOf(item)) && (!b.has(idOf(item)) || !same(item, b.get(idOf(item)))));
    const first = theirs.findIndex(item => m.has(idOf(item)));
    const front = added.filter(item => first > 0 && theirs.indexOf(item) < first);
    return [...front, ...out, ...added.filter(item => !front.includes(item))];
  }
  return mine;
}

export const newItemId = () => randomBytes(6).toString('base64url');

// 하루가 내용의 일부만 고치기: changes [{op: 'set'|'add'|'remove', path: ['items', 'id:abc', 'done'], value}]
// path의 칸: 객체의 이름, 목록의 순서(0부터, 글자나 숫자), 또는 목록 항목의 'id:<id>'. add는 목록 끝에(at: 'start'면 맨 앞에) 넣음
export function applyChanges(data, changes) {
  if (!Array.isArray(changes) || !changes.length) throw new ApiError(400, '바꿀 것을 changes에 적어 주세요.');
  if (changes.length > 50) throw new ApiError(400, '한 번에 50가지까지 바꿀 수 있어요. 나눠서 해 주세요.');
  let root = structuredClone(data);
  changes.forEach((change, number) => {
    const where = `${number + 1}번째`;
    const path = Array.isArray(change?.path) ? change.path.map(String) : [];
    if (path.some(step => BANNED.has(step))) throw new ApiError(400, `${where}: 쓸 수 없는 이름이에요.`);
    const find = (node, step, create) => {
      if (Array.isArray(node)) {
        const index = step.startsWith('id:') ? node.findIndex(item => idOf(item) === step.slice(3)) : /^\d+$/.test(step) ? Number(step) : -1;
        if (index < 0 || index >= node.length) throw new ApiError(404, `${where}: 목록에 '${step}' 항목이 없어요. 내용을 다시 읽어 확인해 주세요.`);
        return index;
      }
      if (!isObject(node)) throw new ApiError(400, `${where}: '${step}' 앞이 목록이나 객체가 아니에요. 내용을 다시 읽어 확인해 주세요.`);
      if (!create && !Object.hasOwn(node, step)) throw new ApiError(404, `${where}: '${step}'이(가) 없어요. 내용을 다시 읽어 확인해 주세요.`);
      return step;
    };
    if (change?.op === 'add') {
      let list = root;
      for (const step of path) list = list[find(list, step)];
      if (!Array.isArray(list)) throw new ApiError(400, `${where}: add는 목록에만 할 수 있어요.`);
      if (change.value === undefined) throw new ApiError(400, `${where}: 넣을 값이 없어요.`);
      const value = structuredClone(change.value);
      const ids = list.map(idOf);
      if (isObject(value) && (idOf(value) === null || ids.includes(idOf(value))) && (!list.length || ids.some(id => id !== null))) value.id = newItemId();
      if (change.at === 'start') list.unshift(value); else list.push(value);
      return;
    }
    if (!['set', 'remove'].includes(change?.op)) throw new ApiError(400, `${where}: op는 set·add·remove 가운데 하나예요.`);
    if (!path.length) throw new ApiError(400, `${where}: 어디를 바꿀지 path에 적어 주세요.`);
    let node = root;
    for (const step of path.slice(0, -1)) node = node[find(node, step)];
    const last = find(node, path.at(-1), change.op === 'set');
    if (change.op === 'set') {
      if (change.value === undefined) throw new ApiError(400, `${where}: 넣을 값이 없어요.`);
      node[last] = structuredClone(change.value);
    } else if (Array.isArray(node)) node.splice(last, 1);
    else delete node[last];
  });
  return root;
}

// 하루에게 보여 줄 때: 사진처럼 긴 data: 글은 크기만
export const forReading = value => JSON.parse(JSON.stringify(value ?? null, (_, item) => (typeof item === 'string' && item.length > 200 && item.startsWith('data:') ? `(그림·파일 ${Math.round(item.length * 0.75 / 1024)}KB)` : item)));
