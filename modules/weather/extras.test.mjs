import test from 'node:test';
import assert from 'node:assert/strict';
import {midBase, nearestCity, parseMid, previousRelease, textCondition} from './mid.mjs';
import {createAirService, nearestStation, pmGrade, stationPoint} from './air.mjs';
import {createUvService, uvBase, uvLevel} from './uv.mjs';
import {sunTimes} from './sun.mjs';

const kst = text => Date.parse(text + ':00+09:00');
const ok = item => ({response: {header: {resultCode: '00'}, body: {items: item}}});

test('mid forecast uses the once-a-day 18:00 release (since 2026-11-26) and the nearest city', () => {
  assert.equal(midBase(kst('2026-12-02T14:00')), '202612011800'); // 06시 발표는 없어짐 → 어제 18시
  assert.equal(midBase(kst('2026-12-02T18:10')), '202612011800'); // 발표 직후 20분은 이전 발표
  assert.equal(midBase(kst('2026-12-02T19:00')), '202612021800');
  assert.equal(midBase(kst('2026-12-02T03:00')), '202612011800');
  assert.equal(previousRelease('202612021800'), '202612011800');
  assert.equal(previousRelease('202701011800'), '202612311800');
  assert.equal(nearestCity(37.4762, 126.8661).name, '광명');
  assert.equal(nearestCity(35.18, 129.07).name, '부산');
  // 활용가이드 2025.12 코드표: 목포 21F20801, 여수 11F20401
  assert.equal(nearestCity(34.81, 126.39).code, '21F20801');
  assert.equal(nearestCity(34.76, 127.66).code, '11F20401');
});

test('mid forecast text and items become daily rows', () => {
  assert.equal(textCondition('흐리고 비').condition, 'rain');
  assert.equal(textCondition('구름많고 비/눈').condition, 'sleet');
  assert.equal(textCondition('구름많음').condition, 'partly');
  assert.equal(textCondition('맑음').condition, 'clear');
  const land = {wf4Am: '맑음', wf4Pm: '구름많음', rnSt4Am: 10, rnSt4Pm: 20, wf8: '흐리고 비', rnSt8: 60};
  const ta = {taMin4: -3, taMax4: 6, taMin8: 1, taMax8: 9};
  assert.deepEqual(parseMid(land, ta, '202612020600').map(d => [d.date, d.min, d.max, d.am.label, d.am.pop, d.pm.condition, d.pm.pop]), [
    ['2026-12-06', -3, 6, '맑음', 10, 'partly', 20],
    ['2026-12-10', 1, 9, '흐리고 비', 60, 'rain', 60], // 8일 뒤부터는 오전·오후 구분 없음
  ]);
});

test('fine dust grades follow the national standard and pick the nearest station', () => {
  assert.deepEqual([pmGrade('pm10', 25), pmGrade('pm10', 81), pmGrade('pm25', 15), pmGrade('pm25', 40), pmGrade('pm25', 90)], ['좋음', '나쁨', '좋음', '나쁨', '매우나쁨']);
  assert.deepEqual(stationPoint({dmX: '37.48', dmY: '126.86'}), {lat: 37.48, lon: 126.86});
  assert.deepEqual(stationPoint({dmX: '126.86', dmY: '37.48'}), {lat: 37.48, lon: 126.86}); // 순서가 바뀌어 와도
  const stations = [{stationName: '종로구', dmX: '37.572', dmY: '127.005'}, {stationName: '철산동', dmX: '37.476', dmY: '126.868'}];
  assert.equal(nearestStation(stations, 37.47, 126.86).stationName, '철산동');
});

test('air service looks up the station once and caches measurements', async () => {
  const calls = [];
  const fetchJson = async url => {
    calls.push(url.pathname.split('/').at(-1));
    if (url.pathname.endsWith('getMsrstnList')) return ok([{stationName: '철산동', dmX: '37.476', dmY: '126.868'}]);
    assert.equal(url.searchParams.get('stationName'), '철산동');
    return ok([{pm10Value: '42', pm25Value: '-', dataTime: '2026-12-02 14:00'}]);
  };
  const air = createAirService({fetchJson});
  assert.deepEqual(await air.measure('k', 37.47, 126.86), {station: '철산동', pm10: 42, pm10Grade: '보통', pm25: null, pm25Grade: null, measuredAt: '2026-12-02 14:00'});
  await air.measure('k', 37.47, 126.86);
  assert.deepEqual(calls, ['getMsrstnList', 'getMsrstnAcctoRltmMesureDnsty']);
});

test('UV index uses the latest release, the nearest 3-hour value and the district code', async () => {
  assert.deepEqual(uvBase(kst('2026-12-02T13:10')), {time: '2026120206', elapsed: 7});
  assert.deepEqual(uvBase(kst('2026-12-02T05:00')), {time: '2026120118', elapsed: 11});
  assert.deepEqual([uvLevel(1), uvLevel(4), uvLevel(7), uvLevel(9), uvLevel(12)], ['낮음', '보통', '높음', '매우높음', '위험']);
  const fetchJson = async url => {
    if (url.hostname === 'dapi.kakao.com') return {documents: [{region_type: 'B', code: '4121010100'}]};
    assert.equal(url.searchParams.get('areaNo'), '4121000000'); // 시군구 단위로 줄임
    return {response: {header: {resultCode: '00'}, body: {items: {item: [{h0: '1', h3: '3', h6: '4', h9: '1'}]}}}};
  };
  const uv = createUvService({fetchJson, now: () => kst('2026-12-02T13:10')});
  assert.deepEqual(await uv.index('k', 'kakao', 37.47, 126.86), {value: 4, level: '보통', max: 4, maxLevel: '보통'}); // 7시간 뒤 → h6
});

test('sunrise and sunset are calculated for the place and date', () => {
  assert.deepEqual(sunTimes(37.5665, 126.978, '2026-12-02'), {sunrise: '07:29', sunset: '17:15'});
  assert.deepEqual(sunTimes(37.5665, 126.978, '2026-06-21'), {sunrise: '05:11', sunset: '19:56'});
});

test('UV tries the 4.0 address first, falls back to 3.0, and names the failing step', async () => {
  const tried = [];
  const fetchJson = async url => {
    if (url.hostname === 'dapi.kakao.com') return {documents: [{region_type: 'B', code: '1114010300'}]};
    tried.push(url.pathname.split('/')[2]);
    if (url.pathname.includes('V5')) throw new SyntaxError('Unexpected token <'); // 4.0 실패
    return {response: {header: {resultCode: '00'}, body: {items: {item: {h0: '5', h3: '6'}}}}}; // 3.0 성공, 결과가 객체 하나
  };
  const uv = createUvService({fetchJson, now: () => kst('2026-12-02T08:00')});
  assert.equal((await uv.index('k', 'kakao', 37.56, 126.99)).value, 5);
  assert.deepEqual(tried, ['LivingWthrIdxServiceV5', 'LivingWthrIdxServiceV4']);

  const failing = createUvService({fetchJson: async url => {
    if (url.hostname === 'dapi.kakao.com') return {documents: [{region_type: 'B', code: '1114010300'}]};
    throw new Error('rejected (400)');
  }, now: () => kst('2026-12-02T08:00')});
  await assert.rejects(failing.index('k', 'kakao', 37.56, 126.99), error => error.step === '자외선 조회');
});
