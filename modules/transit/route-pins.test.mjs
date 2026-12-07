import test from 'node:test';
import assert from 'node:assert/strict';
import {routeKey, orderRoutes, pinsOf, MAX_PINS} from '../../public/transit/route-pins.js';
import {createTripRepository} from '../../public/transit/storage.js';

const walk = minutes => ({type: 3, minutes});
const ride = (type, start, end, lines) => ({type, start, end, lines, minutes: 10});
const route = (id, ...rides) => ({id, segments: [walk(3), ...rides, walk(2)]});

const a = route('a', ride(1, '강남', '시청', ['2호선']));
const b = route('b', ride(2, '강남역', '종로2가', ['146', '740']));
const c = route('c', ride(1, '강남', '교대', ['2호선']), ride(1, '교대', '시청', ['3호선']));

test('경로 열쇠는 타는 구간만 보고, 버스 번호 목록이 달라져도 같다', () => {
  assert.equal(routeKey(a), '1:강남>시청');
  assert.equal(routeKey(c), '1:강남>교대|1:교대>시청');
  assert.equal(routeKey(route('b2', ride(2, '강남역', '종로2가', ['740']))), routeKey(b));
});

test('즐겨찾기한 경로를 맨 위로, 나머지는 원래 순서', () => {
  const ordered = orderRoutes([a, b, c], [routeKey(c), routeKey(b)]);
  assert.deepEqual(ordered.map(r => r.id), ['b', 'c', 'a']);
  assert.deepEqual(ordered.map(r => r.isPinned), [true, true, false]);
  assert.deepEqual(orderRoutes([a, b], []).map(r => r.id), ['a', 'b']);
});

test('이상한 저장 값은 무시한다', () => {
  assert.deepEqual(pinsOf(null), []);
  assert.deepEqual(pinsOf({pinnedRoutes: 'x'}), []);
  assert.deepEqual(pinsOf({pinnedRoutes: ['1:a>b', 3, '']}), ['1:a>b']);
});

function memory() {
  const map = new Map();
  return {getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k)};
}
const place = {name: '시험 장소', address: '시험 주소', x: '127', y: '37'};

test('저장한 길에 즐겨찾기를 켜고 끄며, 이름을 바꿔도 남는다', async () => {
  const repo = createTripRepository(memory());
  const trip = await repo.save({name: '출근', origin: place, destination: place});
  assert.deepEqual(await repo.setPinned(trip.id, routeKey(a), true), [routeKey(a)]);
  assert.deepEqual(await repo.setPinned(trip.id, routeKey(a), true), [routeKey(a)], '두 번 켜도 하나');
  await repo.save({...trip, name: '아침 출근'});
  assert.deepEqual(pinsOf(await repo.get(trip.id)), [routeKey(a)]);
  assert.deepEqual(await repo.setPinned(trip.id, routeKey(a), false), []);
  assert.equal((await repo.get(trip.id)).pinnedRoutes, undefined);
  await assert.rejects(repo.setPinned('없는 길', routeKey(a), true));
  await assert.rejects(repo.setPinned(trip.id, '', true));
  for (let i = 0; i < MAX_PINS; i++) await repo.setPinned(trip.id, `1:a${i}>b`, true);
  await assert.rejects(repo.setPinned(trip.id, '1:z>b', true));
});
