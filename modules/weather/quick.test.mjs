import assert from 'node:assert/strict';
import test from 'node:test';

import {watchWeatherWith} from '../../public/weather/weather-quick.js';

// 날씨를 빨리 보여 주기(public/weather/weather-quick.js): 지난번 날씨 먼저, 현재 위치는 지난번 위치로 먼저 묻기

function world({position, positionError = false, positionMs = 0} = {}) {
  const values = new Map();
  const asked = [];
  const spot = {value: position};
  const deps = {
    storage: {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value))},
    get: async query => { asked.push(query); return {place: query.lat ? `${query.lat},${query.lon}` : '서울', temp: asked.length}; },
    currentPosition: () => new Promise((resolve, reject) => setTimeout(() => (positionError
      ? reject(new Error('현재 위치를 확인하지 못했어요.')) : resolve({latitude: spot.value[0], longitude: spot.value[1]})), positionMs)),
  };
  const watchWeather = (place, show, {now}) => watchWeatherWith({place, show, now, ...deps});
  return {storage: values, asked, spot, watchWeather};
}

test('a saved place shows the last weather first, then the new one; a weather just fetched is not fetched again', async () => {
  const w = world();
  const {watchWeather} = w;
  let clock = 1_000_000;
  const now = () => clock;
  const place = {name: '우리 집', lat: 37.5, lon: 127};
  const seen = [];
  const show = (weather, {cached}) => seen.push([weather.place, weather.temp, cached]);
  await watchWeather(place, show, {now});
  assert.deepEqual(seen, [['우리 집', 1, false]], '처음엔 받아 둔 게 없음');
  await watchWeather(place, show, {now});
  assert.deepEqual(seen.slice(1), [['우리 집', 1, true]], '방금 받은 날씨는 다시 안 받음');
  assert.equal(w.asked.length, 1);
  clock += 20 * 60_000;
  seen.length = 0;
  await watchWeather(place, show, {now});
  assert.deepEqual(seen, [['우리 집', 1, true], ['우리 집', 2, false]], '지난번 날씨를 먼저, 새 날씨로 바꿈');
  clock += 4 * 3600_000;
  seen.length = 0;
  await watchWeather(place, show, {now});
  assert.deepEqual(seen, [['우리 집', 3, false]], '너무 오래된 날씨는 먼저 보여 주지 않음');
});

test('current location asks with the last position while the phone finds the new one', async () => {
  const w = world({position: [37.501, 127.002], positionMs: 30});
  const {watchWeather} = w;
  let clock = 5_000_000;
  const now = () => clock;
  const seen = [];
  const show = (weather, {cached}) => seen.push([weather.place, cached]);
  await watchWeather({current: true}, show, {now});
  assert.deepEqual(seen, [['37.50,127.00', false]], '처음엔 위치를 기다림');
  assert.equal(JSON.parse(w.storage.get('haru-weather-position-v1')).lat, '37.50', '위치는 1km쯤으로 줄여 기억');

  // 같은 곳: 지난번 위치로 바로 묻고(위치를 기다리지 않음), 위치가 같으면 한 번만
  clock += 20 * 60_000;
  seen.length = 0;
  w.asked.length = 0;
  const done = watchWeather({current: true}, show, {now});
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(seen, [['37.50,127.00', true], ['37.50,127.00', false]], '위치가 잡히기 전에 이미 새 날씨까지 그림');
  await done;
  assert.equal(w.asked.length, 1);

  // 다른 곳으로 옮김: 먼저 지난번 곳, 위치가 잡히면 새 곳
  clock += 20 * 60_000;
  seen.length = 0;
  w.spot.value = [35.18, 129.08];
  await watchWeather({current: true}, show, {now});
  assert.deepEqual(seen.map(s => s[0]), ['37.50,127.00', '37.50,127.00', '35.18,129.08']);

  // 위치를 못 잡아도 지난번 위치의 날씨는 보여 줌
  clock += 20 * 60_000;
  seen.length = 0;
  const lost = world({positionError: true, positionMs: 1});
  lost.storage.set('haru-weather-position-v1', JSON.stringify({lat: '35.18', lon: '129.08'}));
  const weather = await lost.watchWeather({current: true}, show, {now});
  assert.equal(weather.place, '35.18,129.08');
  // 받아 둔 것도 지난 위치도 없으면 오류
  const empty = world({positionError: true});
  await assert.rejects(empty.watchWeather({current: true}, show, {now}), /현재 위치를 확인하지 못했어요/);
  assert.equal(empty.asked.length, 0);
});
