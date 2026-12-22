import test from 'node:test';
import assert from 'node:assert/strict';
import {createArrivalService} from './arrivals.mjs';
import {comingTrains, stationIds} from './train-positions.mjs';

// 도착정보의 빈자리를 열차 위치로 채우기 (2026-12-23 출근 알림에 '전역 도착' 하나만 나온 일)

const NOW = Date.parse('2026-12-23T07:40:00+09:00');
const AT = '2026-12-23 07:40:00';
const train = (trainNo, statnId, statnNm, extra = {}) => ({trainNo, statnId: String(statnId), statnNm, statnTid: '1007000709', statnTnm: '장암', updnLine: '0', trainSttus: '1', directAt: '0', recptnDt: AT, ...extra});
const row = (btrainNo, arvlMsg2, arvlCd, away, extra = {}) => ({subwayId: '1007', statnNm: '철산', statnFid: '1007000748', statnId: '1007000747', statnTid: '1007000746', trainLineNm: '장암행 - 가산디지털단지방면', bstatnNm: '장암', btrainSttus: '일반', barvlDt: '0', btrainNo, arvlMsg2, arvlCd, ordkey: `010${String(away).padStart(2, '0')}장암0`, recptnDt: AT, ...extra});
const target = {provider: 'subway', station: '철산', lineId: '1007', nextStation: '가산디지털단지'};
const ids = {station: '1007000747', next: '1007000746'};
const running = [
  train('7050', 1007000747, '철산', {trainSttus: '2'}), train('7052', 1007000748, '광명사거리'), train('7056', 1007000751, '까치울'), train('7054', 1007000749, '천왕'),
  train('7049', 1007000746, '가산디지털단지', {updnLine: '1', statnTid: '1007000761', statnTnm: '석남'}),   // 반대 방향
  train('7053', 1007000749, '천왕', {statnTid: '1007000750', statnTnm: '온수', updnLine: '1'}),              // 이 역에서 멀어지는 열차
];
const service = (rows, positions, asked = []) => createArrivalService({env: {SEOUL_SUBWAY_API_KEY: 'k'}, now: () => NOW, fetchJson: async url => {
  asked.push(String(url).includes('realtimePosition') ? '위치' : '도착');
  if (!String(url).includes('realtimePosition')) return {realtimeArrivalList: rows};
  if (positions instanceof Error) throw positions;
  return {realtimePositionList: positions};
}});

test('a train that has just left does not cost us the next one: the one arriving and the one after are shown', async () => {
  const {arrivals} = await service([row('7050', '철산 출발', '2', 0), row('7052', '전역 도착', '5', 1)], running).get(target);
  assert.deepEqual(arrivals.map(a => a.message), ['전역 도착', '약 3분 후 (천왕)']);
  assert.equal(arrivals[1].destination, '장암');
  assert.ok(arrivals.every(a => !('train' in a) && !('remake' in a)));
});

test('two trains from the agency are left alone, and a failing position service changes nothing', async () => {
  const asked = [];
  const rows = [row('7052', '전역 도착', '5', 1), row('7054', '6분 후 (천왕)', '99', 2, {barvlDt: '360'})];
  assert.deepEqual((await service(rows, running, asked).get(target)).arrivals.map(a => a.message), ['전역 도착', '약 6분 후 (천왕)']);
  assert.deepEqual(asked, ['도착'], '두 대가 있으면 위치는 안 물음');
  const failed = await service([rows[0]], new Error('x')).get(target);
  assert.deepEqual([failed.status, failed.arrivals.map(a => a.message)], ['ok', ['전역 도착']]);
});

test('with nothing in our direction, the other direction tells which way is which', async () => {
  const back = row('7049', '전역 도착', '5', 1, {trainLineNm: '석남행 - 광명사거리방면', statnFid: '1007000746', statnTid: '1007000748'});
  assert.deepEqual(stationIds([back], () => false), ids);
  const {arrivals} = await service([back], running).get(target);
  assert.deepEqual(arrivals.map(a => a.message), ['약 1분 후 (광명사거리)', '약 3분 후 (천왕)']);
});

test('trains that do not come here are never added', () => {
  const names = (list, where = ids) => comingTrains(list, where, NOW).map(t => t.name);
  assert.deepEqual(names(running), ['광명사거리', '천왕', '까치울']);
  assert.deepEqual(names([train('1', 1007000748, '광명사거리', {recptnDt: '2026-12-23 07:30:00'}), train('2', 1007000748, '광명사거리', {directAt: '1'}), train('3', 1007000749, '천왕', {statnTid: '1007000748'})]), [], '오래된 위치·급행·못 미쳐 끝나는 열차');
  // 가지: 1호선 가산디지털단지(가지)로는 구로를 지나 온 열차만, 인천 쪽 열차는 아님
  const gasan = {station: '1001080142', next: '1001080143'};
  const one = (id, name, to) => train('9', id, name, {statnTid: String(to), updnLine: '1'});
  assert.deepEqual(comingTrains([one(1001000140, '신도림', 1001080157), one(1001000139, '영등포', 1001000161), one(1001000145, '온수', 1001000161)], gasan, NOW).map(t => [t.name, t.away]), [['신도림', 2]]);
  // 2호선 순환: 시청 ↔ 충정로를 넘어 세고, 사이에 성수가 있으면(거기서 끝날 수 있음) 안 붙임
  const two = (id, name, updnLine) => train('8', id, name, {statnTid: '1002000211', statnTnm: '성수종착', updnLine});
  const cityHall = {station: '1002000201', next: '1002000202'};
  assert.deepEqual(comingTrains([two(1002000242, '아현', '0'), two(1002000204, '을지로4가', '1'), two(1002000204, '을지로4가', '0')], cityHall, NOW).map(t => [t.name, t.away]), [['아현', 2]]);
  assert.deepEqual(comingTrains([two(1002000210, '뚝섬', '0')], {station: '1002000213', next: '1002000214'}, NOW), []);
});
