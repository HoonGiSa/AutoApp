import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlaceStore} from '../public/weather/my-places.js';

function memory(initial = {}) {
  const data = {...initial};
  return {data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }};
}

test('my weather places start with one region and can be added and removed', async () => {
  const store = createPlaceStore(memory());
  assert.deepEqual((await store.list()).map(p => p.name), ['서울 중구']);

  const home = await store.add({name: '경기 광명시 철산동', address: '경기 광명시 철산동', lat: 37.4762, lon: 126.8661});
  assert.equal((await store.list()).length, 2);
  // 거의 같은 좌표는 다시 추가하지 않고 기존 지역을 돌려줍니다.
  assert.equal((await store.add({name: '철산역', lat: 37.4765, lon: 126.8663})).id, home.id);
  assert.equal((await store.list()).length, 2);

  await store.remove('starter-seoul-jung');
  assert.deepEqual((await store.list()).map(p => p.name), ['경기 광명시 철산동']);
  await store.remove(home.id);
  assert.deepEqual(await store.list(), []); // 모두 지우면 빈 목록 (처음 지역이 되살아나지 않음)
});

test('invalid places and broken storage are rejected', async () => {
  const store = createPlaceStore(memory());
  await assert.rejects(store.add({name: '도쿄', lat: 35.68, lon: 139.76}));
  await assert.rejects(store.add({name: '', lat: 37.5, lon: 127}));
  const broken = createPlaceStore(memory({'haru-weather-places-v1': '{"x":1}'}));
  await assert.rejects(broken.list());
});
