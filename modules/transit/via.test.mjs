import test from 'node:test';
import assert from 'node:assert/strict';
import {createTransitModule} from './index.mjs';
import {createTripRepository, tripPath} from '../../public/transit/storage.js';
import {COMBINED_LIMIT, FIRST_REPEAT, SECOND_REPEAT, combinePaths, joinPaths, walkingPath} from './via.mjs';

// 경유지 경로: 앞·뒤 구간을 따로 찾아 이어 붙임 (늘 타는 환승 길이 ODsay 한 번 검색에 안 나올 때)

const walk = minutes => ({trafficType: 3, sectionTime: minutes, distance: minutes * 70});
const ride = (type, name, start, end, minutes = 10) => ({trafficType: type, sectionTime: minutes, startName: start, endName: end, lane: [type === 1 ? {name} : {busNo: name, busProviderCode: 10, busLocalBlID: '1'}], startArsID: '22-001', startLocalStationID: '1'});
const path = (totalTime, subPath, payment = 1500) => ({info: {totalTime, totalWalkTime: subPath.filter(s => s.trafficType === 3).reduce((n, s) => n + s.sectionTime, 0), payment}, subPath});

test('two legs join into one route; the walks at the stop-over become one transfer walk', () => {
  const subway = path(40, [walk(5), ride(1, '수도권 7호선', '철산', '대림'), walk(0), ride(1, '수도권 2호선', '대림', '강남'), walk(2)]);
  const bus = path(12, [walk(3), ride(2, '서초03', '강남역.삼성전자', '현대렉시온오피스텔'), walk(4)]);
  const joined = joinPaths(subway, bus);
  assert.equal(joined.info.totalTime, 52);
  assert.equal(joined.info.totalWalkTime, 14);
  assert.equal(joined.info.payment, null, '환승 할인 때문에 요금은 더하지 않음');
  assert.deepEqual(joined.subPath.map(s => s.trafficType), [3, 1, 3, 1, 3, 2, 3]);
  assert.equal(joined.subPath[4].sectionTime, 5, '강남역에서 내려 걷기 2분 + 타러 걷기 3분');
  assert.equal(joined.subPath[4].distance, 350);
  // 걷기로 끝나지 않으면 그대로 이어 붙임
  assert.equal(joinPaths(path(5, [ride(1, 'A', 'a', 'b')]), path(5, [ride(2, 'B', 'b', 'c')])).subPath.length, 2);
  // 시간 정보가 빠지면 합계도 모름
  assert.equal(joinPaths(path(null, [walk(1)]), path(5, [walk(1)])).info.totalTime, null);
});

test('the five fastest of each leg are paired, fastest first, without the same leg repeating card after card', () => {
  const first = [30, 10, 50, 20, 40, 60, 70].map(t => path(t, [walk(1), ride(1, 'L' + t, 'a' + t, 'v'), walk(1)]));
  const second = [5, 15, 25, 35, 45, 55].map(t => path(t, [walk(1), ride(2, 'B' + t, 'v', 'z' + t), walk(1)]));
  const combined = combinePaths(first, second);
  assert.equal(combined.length, COMBINED_LIMIT);
  assert.equal(combined[0].info.totalTime, 15);
  assert.ok(combined.every((p, i) => i === 0 || p.info.totalTime >= combined[i - 1].info.totalTime));
  const names = combined.map(p => p.subPath.filter(s => s.lane).map(s => s.lane[0].name || s.lane[0].busNo));
  assert.ok(!names.flat().some(n => n === 'L60' || n === 'B55'), '각 구간 빠른 5개만');
  const most = index => Math.max(...Object.values(Object.groupBy(names, n => n[index])).map(list => list.length));
  assert.ok(most(0) <= FIRST_REPEAT, '같은 앞 구간은 2번까지');
  assert.ok(most(1) <= SECOND_REPEAT, '같은 뒷 구간은 3번까지');
  assert.deepEqual(combinePaths([], second), []);
  // 타는 구간이 같고 걷는 길만 다르면 빠른 것 하나만
  const twin = [path(20, [walk(1), ride(1, '7호선', '철산', '강남'), walk(1)]), path(22, [walk(3), ride(1, '7호선', '철산', '강남'), walk(1)])];
  assert.equal(combinePaths(twin, [path(5, [walk(1), ride(2, '서초03', '강남', '회사'), walk(1)])]).length, 1);
});

test('a leg within 700m is a short walk', () => {
  const walkPath = walkingPath({x: 127.0276, y: 37.4979}, {x: 127.0276, y: 37.5024}); // 약 500m 북쪽
  assert.deepEqual(walkPath.subPath.map(s => s.trafficType), [3]);
  assert.ok(walkPath.info.totalTime >= 8 && walkPath.info.totalTime <= 12, String(walkPath.info.totalTime));
});

test('route search with a stop-over asks both legs and keeps live arrivals for every ride', async () => {
  const asked = [];
  const fetchJson = async url => {
    const p = url.searchParams;
    asked.push(`${p.get('SX')},${p.get('SY')}>${p.get('EX')},${p.get('EY')}`);
    if (p.get('SX') === '126.86') return {result: {path: [path(40, [walk(5), ride(1, '수도권 2호선', '대림', '강남'), walk(2)])]}};
    if (p.get('EX') === '127.03') return {error: [{code: '-98', message: '출, 도착지가 700m이내입니다.'}]};
    return {result: {path: [path(12, [walk(3), ride(2, '서초03', '강남역', '회사앞'), walk(4)])]}};
  };
  const module = createTransitModule({env: {ODSAY_API_KEY: 'test-only'}, fetchJson});
  const search = params => module.routes.find(r => r.path === 'routes').handle({url: new URL('http://haru/?' + new URLSearchParams(params))});

  const viaResult = await search({sx: '126.86', sy: '37.47', vx: '127.02', vy: '37.49', ex: '127.04', ey: '37.48'});
  assert.deepEqual(asked, ['126.86,37.47>127.02,37.49', '127.02,37.49>127.04,37.48']);
  const [route] = viaResult.routes;
  assert.equal(route.minutes, 52);
  assert.equal(route.fare, null);
  assert.deepEqual(route.segments.filter(s => s.type !== 3).map(s => s.lines[0]), ['수도권 2호선', '서초03']);
  const live = await module.routes.find(r => r.path === 'arrivals').handle({url: new URL('http://haru/?route=' + route.arrivalToken)});
  assert.deepEqual(live.groups.map(g => g.start), ['대림', '강남역'], '두 구간 모두 실시간 조회 대상');

  // 경유지가 도착지 700m 안: 뒷 구간은 걷기
  const near = await search({sx: '126.86', sy: '37.47', vx: '127.03', vy: '37.49', ex: '127.03', ey: '37.493'});
  assert.equal(near.routes[0].segments.filter(s => s.type !== 3).length, 1);

  // 경유지가 없으면 한 번만
  asked.length = 0;
  await search({sx: '126.86', sy: '37.47', ex: '127.04', ey: '37.48'});
  assert.equal(asked.length, 1);
  // 경유지 좌표가 하나만 있으면 거절
  await assert.rejects(search({sx: '126.86', sy: '37.47', vx: '127.02', ex: '127.04', ey: '37.48'}), /좌표/);
});

test('a saved trip keeps its stop-over, and trips without one stay as they were', async () => {
  const map = new Map();
  const storage = {getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k)};
  const repo = createTripRepository(storage);
  const place = (name, x) => ({name, address: name + ' 주소', x: String(x), y: '37.5'});
  const commute = await repo.save({name: '출근', origin: place('집', 126.8), via: place('강남역', 127.02), destination: place('회사', 127.03)});
  assert.equal((await repo.get(commute.id)).via.name, '강남역');
  assert.equal(tripPath(commute), '집 → 강남역 → 회사');
  const home = await repo.save({name: '본가', origin: place('집', 126.8), destination: place('본가', 127.1)});
  assert.equal('via' in home, false);
  assert.equal(tripPath(home), '집 → 본가');
  // 경유지를 빼고 다시 저장하면 사라짐
  const plain = await repo.save({...commute, via: null});
  assert.equal('via' in plain, false);
  await assert.rejects(repo.save({name: '이상한 길', origin: place('집', 126.8), via: {name: '좌표 없음'}, destination: place('회사', 127.03)}), /경유지/);
});

test('하루 asks the saved stop-over too, or one named in the question', async () => {
  const {transitTools} = await import('./tools.mjs');
  const asked = [];
  const tools = transitTools({
    findPlace: async name => ({name, x: '127.5', y: '37.5'}),
    searchRoutes: async ({url}) => { asked.push(Object.fromEntries(url.searchParams)); return {routes: [], fetchedAt: 'now'}; },
    liveArrivals: async () => ({groups: []}),
  });
  const routes = tools.find(t => t.name === 'routes');
  const place = (name, x) => ({name, address: '', x: String(x), y: '37.5'});
  const trips = [{name: '출근', origin: place('집', 126.8), via: place('강남역', 127.02), destination: place('회사', 127.03)}];
  const result = await routes.run({args: {trip: '출근'}, userData: () => trips});
  assert.equal(result.via, '강남역');
  assert.deepEqual([asked[0].vx, asked[0].vy], ['127.02', '37.5']);
  await routes.run({args: {from: '철산역', to: '회사', via: '강남역'}, userData: () => []});
  assert.equal(asked[1].vx, '127.5');
  await routes.run({args: {from: '철산역', to: '회사'}, userData: () => []});
  assert.equal('vx' in asked[2], false);
  const saved = await tools.find(t => t.name === 'saved_trips').run({userData: () => trips});
  assert.equal(saved.trips[0].via, '강남역');
});

test('the same leg within 3 minutes is fetched from ODsay once (daily quota), failures are not kept', async () => {
  let calls = 0, clock = 0, fail = false;
  const fetchJson = async () => { calls++; return fail ? {error: [{code: '429', message: 'Daily quota exceeded'}]} : {result: {path: [path(12, [walk(3), ride(2, '서초03', '강남역', '회사앞'), walk(4)])]}}; };
  const module = createTransitModule({env: {ODSAY_API_KEY: 'test-only'}, fetchJson, now: () => clock});
  const search = params => module.routes.find(r => r.path === 'routes').handle({url: new URL('http://haru/?' + new URLSearchParams(params))});
  const trip = {sx: '126.86', sy: '37.47', ex: '127.04', ey: '37.48'};
  const [a, b] = await Promise.all([search(trip), search(trip)]);
  assert.equal(calls, 1, '동시에 온 같은 검색도 한 번');
  assert.notEqual(a.routes[0].arrivalToken, undefined);
  assert.equal(b.routes.length, 1);
  clock += 179000; await search(trip); assert.equal(calls, 1);
  clock += 2000; fail = true;
  await assert.rejects(search(trip), /한도/);
  fail = false; await search(trip); assert.equal(calls, 3, '실패는 저장하지 않음');
});
