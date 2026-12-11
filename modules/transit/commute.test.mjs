import assert from 'node:assert/strict';
import test from 'node:test';
import {arrivalLine, inGuideTime, createCommute, routeSummary} from './commute.mjs';
import {routeKey} from '../../public/transit/route-pins.js';
import {sentOf, transferPlaces} from '../../public/settings/location/config.js';

// 출퇴근 길 안내 알림: 출발 때 첫 승차 지점 도착 정보 + 경로 요약, 환승하려고 내리는 곳에 도착하면 다음 도착 정보

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 10, 9, 0);
const stations = names => names.map((stationName, index) => ({index, stationID: index, stationName, x: String(127 + index / 100), y: String(37 + index / 100)}));
const walk = minutes => ({type: 3, minutes, start: '', end: '', stops: null, lines: [], stations: []});
const bus = {type: 2, minutes: 12, start: '회사앞', end: '시청역', stops: 5, lines: ['5626', '5714'], stations: stations(['회사앞', '가', '나', '다', '라', '시청역'])};
const subway = {type: 1, minutes: 25, start: '시청', end: '집앞역', stops: 8, lines: ['2호선'], stations: stations(['시청', '을지로입구', '집앞역'])};
const fast = {id: 0, arrivalToken: 'fast', minutes: 40, transfers: 0, segments: [walk(3), {...subway, start: '회사역', lines: ['9호선']}, walk(4)]};
const usual = {id: 1, arrivalToken: 'usual', minutes: 45, transfers: 1, segments: [walk(3), bus, walk(2), subway, walk(4)]};
const trip = {id: 't1', name: '퇴근', origin: {name: '회사', address: '', x: 127, y: 37}, destination: {name: '집', address: '', x: 127.1, y: 37.1}, pinnedRoutes: [routeKey(usual)]};
const GROUPS = {
  usual: [
    {start: '회사앞', items: [{label: '5626', status: 'ok', arrivals: [{message: '약 3분 후 · 2정류장 전'}, {message: '약 9분 후'}, {message: '약 20분 후'}]}, {label: '5714', status: 'empty', arrivals: []}]},
    {start: '시청', items: [{label: '2호선', status: 'ok', arrivals: [{message: '전역 출발'}]}]},
  ],
  fast: [{start: '회사역', items: [{label: '9호선', status: 'ok', arrivals: [{message: '5분 후'}]}]}],
};

function setup({routes = [fast, usual], live = true} = {}) {
  const calls = [];
  const commute = createCommute({
    searchRoutes: async ({url}) => { calls.push(url.search); return {routes}; },
    liveArrivals: async ({url}) => { if (!live) throw new Error('끊김'); return {groups: GROUPS[url.searchParams.get('route')]}; },
    log: {error() {}},
  });
  return {commute, calls};
}
const leave = (at = T0) => ({kind: 'leave', place: '회사', at});

test('leaving the start of a saved trip tells the next arrival first, then the route', async () => {
  const {commute, calls} = setup();
  const [notice] = await commute.notices({event: leave(), trips: [trip], prefs: {guide: true}, recent: [leave()], receivedAt: T0 + 20_000});
  assert.equal(notice.title, '퇴근 · 회사 → 집');
  assert.equal(notice.body, '회사앞 5626: 이번 약 3분 후 · 2정류장 전 | 다음 약 9분 후\n5714: 도착 정보 없음\n버스 5626/5714 → 지하철 2호선 · 45분 · 환승 1번', '즐겨찾기한 경로가 가장 빠른 경로보다 먼저');
  assert.equal(notice.url, '/transit/');
  assert.equal(calls.length, 1);

  // 즐겨찾기가 없으면 가장 좋은(맨 앞) 경로
  const [plain] = await commute.notices({event: leave(), trips: [{...trip, pinnedRoutes: []}], prefs: {guide: true}, recent: [], receivedAt: T0});
  assert.equal(plain.body, '회사역 9호선: 5분 후\n지하철 9호선 · 40분');
});

test('no guide when it is off, late, repeated, or the place starts no trip', async () => {
  const {commute, calls} = setup();
  const ask = extra => commute.notices({event: leave(), trips: [trip], prefs: {guide: true}, recent: [leave()], receivedAt: T0, ...extra});
  assert.deepEqual(await ask({prefs: {notify: true}}), [], '스위치가 꺼져 있음');
  assert.deepEqual(await ask({receivedAt: T0 + 11 * MIN}), [], '출발한 지 10분 넘어 닿음');
  assert.deepEqual(await ask({recent: [leave(), leave(T0 - 5 * MIN)]}), [], '5분 전에도 같은 곳 출발 (구역 경계에서 들락날락)');
  assert.deepEqual(await ask({event: {kind: 'leave', place: '집', at: T0}}), [], '집에서 출발하는 길은 저장 안 함');
  assert.deepEqual(await ask({event: {kind: 'enter', place: '회사', at: T0}}), [], '도착은 안내 없음');
  assert.equal(calls.length, 0, '안내하지 않을 때는 경로도 찾지 않음');
  assert.equal((await ask({recent: [leave(), leave(T0 - 40 * MIN)]})).length, 1, '40분 전 출발은 다른 출발로 봄');

  const offline = setup({live: false});
  const [notice] = await offline.commute.notices({event: leave(), trips: [trip], prefs: {guide: true}, recent: [], receivedAt: T0});
  assert.equal(notice.body, '회사앞 도착 정보를 못 받았어요\n버스 5626/5714 → 지하철 2호선 · 45분 · 환승 1번', '도착 정보를 못 받아도 경로는 알림');
});

test('two stops before a transfer the next ride is announced, only on that journey', async () => {
  const places = transferPlaces(trip, usual);
  assert.deepEqual(places.map(p => [p.name, p.stop, p.rad, p.transfer]), [['퇴근 환승1', '시청역', 250, {trip: 't1', ride: 1, at: '시청'}]], '갈아타려고 내리는 정류장(버스의 마지막 정류장)');
  assert.equal(places[0].lat, 37.05);
  const sent = sentOf(places);
  assert.deepEqual(sent[0].transfer, places[0].transfer);
  assert.equal(JSON.stringify(sent).includes('37.03'), false, '기억하는 것에 좌표는 없음');

  const {commute} = setup();
  const enter = {kind: 'enter', place: '퇴근 환승1', at: T0 + 10 * MIN};
  const ask = extra => commute.notices({event: enter, trips: [trip], prefs: {guide: true, sent}, recent: [enter, leave()], receivedAt: enter.at + 30_000, ...extra});
  const [notice] = await ask();
  assert.equal(notice.title, '환승 · 시청');
  assert.equal(notice.body, '2호선: 전역 출발\n지하철 2호선 → 집앞역');

  assert.deepEqual(await ask({recent: [enter]}), [], '회사에서 출발한 기록이 없으면(반대 방향·다른 날) 안내 없음');
  assert.deepEqual(await ask({recent: [enter, leave(T0 - 4 * 60 * MIN)]}), [], '출발이 3시간보다 오래됨');
  assert.deepEqual(await ask({receivedAt: enter.at + 6 * MIN}), [], '5분 넘게 늦게 닿음');
  assert.deepEqual(await ask({recent: [enter, leave(), {...enter, at: enter.at - 2 * MIN}]}), [], '방금 같은 구역에 들어왔었음');
  assert.deepEqual(await ask({prefs: {guide: true, sent: [{name: '퇴근 환승1', tst: 1, rid: 'haru1'}]}}), [], '환승 구역으로 기억한 곳이 아님');
  // 구역을 만든 뒤 안내 경로가 바뀌면(즐겨찾기를 풀어 가장 빠른 경로가 됨) 엉뚱한 안내를 하지 않음
  assert.deepEqual(await ask({trips: [{...trip, pinnedRoutes: []}]}), []);
});

test('a ride of one stop gets its region where it is boarded; routes without a transfer get none', () => {
  assert.deepEqual(transferPlaces(trip, fast), [], '갈아타지 않는 경로');
  const short = {...usual, segments: [{...bus, stations: stations(['회사앞', '시청역'])}, subway, {...bus, start: '집앞역', stations: stations(['집앞역', '마', '집앞'])}]};
  const places = transferPlaces(trip, short);
  assert.deepEqual(places.map(p => [p.name, p.stop, p.transfer.ride]), [['퇴근 환승1', '시청역', 1], ['퇴근 환승2', '집앞역', 2]], '구간마다 내리는 곳');
  const blank = {...usual, segments: [{...bus, stations: [{stationName: '회사앞', x: '', y: ''}]}, subway]};
  assert.deepEqual(transferPlaces(trip, blank).map(p => p.stop), ['시청'], '내리는 곳 좌표가 없으면 다음에 타는 곳');
  assert.deepEqual(transferPlaces(trip, undefined), []);
});

test('arrival and route lines stay short', () => {
  assert.equal(arrivalLine(undefined), '');
  assert.equal(arrivalLine({items: [{label: '1', status: 'error', arrivals: [], message: '조회 실패'}]}), '');
  assert.equal(routeSummary({minutes: null, transfers: 0, segments: [bus]}), '버스 5626/5714');
});

test('guides only in the hours picked for that trip, and on weekdays when asked', async () => {
  const {commute} = setup();
  const ask = (prefs, at = T0) => commute.notices({event: leave(at), trips: [trip], prefs: {guide: true, ...prefs}, recent: [], receivedAt: at});
  const evening = {guideTimes: {t1: {from: '17:00', to: '20:30'}}};
  assert.equal((await ask(evening)).length, 1, '18:00은 시간대 안');
  assert.equal((await ask(evening, T0 - 6 * 60 * MIN)).length, 0, '점심(12:00)에 나설 때는 안 알림');
  assert.equal((await ask({guideTimes: {other: {from: '06:00', to: '07:00'}}})).length, 1, '시간대를 안 정한 길은 언제나');
  assert.equal(inGuideTime({guideTimes: {t1: {from: '22:00', to: '02:00'}}}, trip, T0 + 7 * 60 * MIN), true, '자정을 넘는 시간대');
  assert.equal(inGuideTime({guideTimes: {t1: {from: '22:00', to: '02:00'}}}, trip, T0), false);
  assert.equal((await ask({guideWeekdays: true})).length, 1, '목요일');
  assert.equal((await ask({guideWeekdays: true}, T0 + 2 * 24 * 60 * MIN)).length, 0, '토요일');
  // 환승 안내: 시간대 밖에 나선 길이면 안 함
  const sent = sentOf(transferPlaces(trip, usual));
  const noon = T0 - 6 * 60 * MIN;
  const enter = {kind: 'enter', place: '퇴근 환승1', at: noon + 10 * MIN};
  assert.deepEqual(await commute.notices({event: enter, trips: [trip], prefs: {guide: true, sent, ...evening}, recent: [leave(noon), enter], receivedAt: enter.at}), []);
});

test('arrival line marks express trains as [급행]', async () => {
  const {arrivalLine} = await import('./commute.mjs');
  const group = {items: [{label: '수도권 1호선', arrivals: [
    {message: '약 3분 후 (독산)', seconds: 190, kind: '일반'},
    {message: '약 8분 후 · 4정거장 전 (관악)', seconds: 480, kind: '급행'},
  ]}, {label: '종로11', arrivals: [{message: '출발대기', seconds: null}]}]};
  assert.equal(arrivalLine(group), '1호선: 이번 약 3분 후 (독산) | 다음 약 8분 후 · 4정거장 전 (관악) [급행]\n종로11: 출발대기');
});
