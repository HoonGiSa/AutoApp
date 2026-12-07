// 기능 탭의 기능 순서 (사람마다). 모듈 id 배열로 저장합니다.
// 이 기기에 저장하고, 로그인했으면 계정별 서버에도 저장합니다 (apps.js가 /sync.js의 syncedStorage를 넘김).
// 순서에 없는 기능(새로 생긴 기능)은 원래 순서대로 맨 뒤에, 없어진 기능은 그냥 빠집니다.

export const ORDER_KEY = 'haru-apps-order-v1';
const ID_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
const LIMIT = 100;

export function readOrder(storage) {
  try {
    const list = JSON.parse(storage.getItem(ORDER_KEY));
    return Array.isArray(list) ? list.filter(id => typeof id === 'string' && ID_PATTERN.test(id)).slice(0, LIMIT) : [];
  } catch {
    return [];
  }
}

export function writeOrder(storage, ids) {
  const clean = [...new Set(ids)].filter(id => typeof id === 'string' && ID_PATTERN.test(id)).slice(0, LIMIT);
  storage.setItem(ORDER_KEY, JSON.stringify(clean));
  return clean;
}

export function sortModules(modules, order) {
  const rank = new Map(order.map((id, i) => [id, i]));
  return modules
    .map((module, i) => ({module, key: rank.has(module.id) ? rank.get(module.id) : order.length + i}))
    .sort((a, b) => a.key - b.key)
    .map(item => item.module);
}

// 끌어서 자리 바꾸기: from 칸과 to 칸의 두 기능만 서로 바꿈 (다른 기능은 제자리)
export function swapped(ids, from, to) {
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}
