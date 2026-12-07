import test from 'node:test';
import assert from 'node:assert/strict';
import {ORDER_KEY, readOrder, sortModules, writeOrder} from '../public/apps/order.js';

// 기능 탭의 기능 순서 (사람마다 저장)

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v))};
}
const modules = ['transit', 'weather', 'calendar'].map(id => ({id}));
const ids = list => list.map(m => m.id);

test('saved order comes first, new features follow in the server order', () => {
  assert.deepEqual(ids(sortModules(modules, [])), ['transit', 'weather', 'calendar'], '저장한 순서가 없으면 원래 순서');
  assert.deepEqual(ids(sortModules(modules, ['calendar', 'transit'])), ['calendar', 'transit', 'weather'], '순서에 없는 기능은 뒤로');
  assert.deepEqual(ids(sortModules(modules, ['gone', 'weather'])), ['weather', 'transit', 'calendar'], '없어진 기능은 무시');
});

test('order is stored as clean module ids and broken values are ignored', () => {
  const storage = memoryStorage();
  assert.deepEqual(writeOrder(storage, ['weather', 'weather', 'BAD id', 'calendar']), ['weather', 'calendar']);
  assert.equal(storage.getItem(ORDER_KEY), '["weather","calendar"]');
  assert.deepEqual(readOrder(storage), ['weather', 'calendar']);
  assert.deepEqual(readOrder(memoryStorage({[ORDER_KEY]: '{oops'})), []);
  assert.deepEqual(readOrder(memoryStorage({[ORDER_KEY]: '{"a":1}'})), []);
});

test('dragging swaps only the two cards, other cards stay put', async () => {
  const {swapped} = await import('../public/apps/order.js');
  const start = ['a', 'b', 'c', 'd'];
  assert.deepEqual(swapped(start, 0, 2), ['c', 'b', 'a', 'd'], '왼쪽 위 ↔ 왼쪽 아래: 오른쪽 줄은 그대로');
  assert.deepEqual(swapped(start, 0, 1), ['b', 'a', 'c', 'd'], '좌우');
  assert.deepEqual(swapped(start, 3, 3), start, '제자리');
});
