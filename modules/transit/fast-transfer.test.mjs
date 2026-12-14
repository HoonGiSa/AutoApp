import test from 'node:test';
import assert from 'node:assert/strict';
import {createFastTransfer, findFastTransfer, lineKey, quickLabel, stationKey} from './fast-transfer.mjs';
import {FAST_TRANSFER_ROWS} from './fast-transfer-data.mjs';
import {summarizeRoutes} from './routes.mjs';
import {quickLine} from './commute.mjs';
import {readFileSync} from 'node:fs';

// 빠른 환승: 서울교통공사 환승정보 표에서 내릴 칸·문 찾기

test('the table has the expected shape (11 fields a row, known stations)', () => {
  assert.ok(FAST_TRANSFER_ROWS.length > 900);
  for (const row of FAST_TRANSFER_ROWS) assert.equal(row.split('|').length, 11, row);
  assert.ok(FAST_TRANSFER_ROWS.some(row => row.startsWith('가산디지털단지|2748|7|남구로|4|3|')));
});

test('names are normalised the same way on both sides', () => {
  assert.equal(stationKey('총신대입구(이수)'), '총신대입구');
  assert.equal(stationKey('서울역'), stationKey('서울'));
  assert.equal(stationKey('역삼'), '역삼');
  assert.equal(lineKey('수도권 7호선'), '7');
  assert.equal(lineKey('수도권 신분당선'), '신분당선');
  assert.equal(lineKey('수도권 수인분당선'), '수인분당선');
  assert.equal(lineKey('수도권 경의중앙선'), '경의선');
  assert.equal(lineKey('인천 1호선'), '인천선');
  assert.equal(lineKey('인천 2호선'), '인천2');
  assert.equal(lineKey('수도권 공항철도'), '공항철도');
  assert.equal(lineKey('김포골드라인'), null);
});

test('the car is chosen by the direction the train was heading (not the station it came from)', () => {
  // 7호선 철산 → 가산디지털단지(남구로 쪽으로 가던 열차)에서 1호선 구로 방향
  assert.deepEqual(findFastTransfer({station: '가산디지털단지', line: '수도권 7호선', previous: '철산', next: '구로', nextLine: '수도권 1호선'}),
    {car: 4, door: 3, boardCar: 1, boardDoor: 2, seconds: 253});
  // 반대쪽에서 오면 다른 칸
  assert.equal(quickLabel(findFastTransfer({station: '가산디지털단지', line: '수도권 7호선', previous: '남구로', next: '구로', nextLine: '수도권 1호선'})), '5-1');
  assert.equal(quickLabel(findFastTransfer({station: '서울역', line: '수도권 1호선', previous: '남영', next: '숙대입구', nextLine: '수도권 4호선'})), '10-4');
});

test('a neighbour with the same name on two lines is told apart by the line being boarded', () => {
  const from = {station: '왕십리', line: '수도권 2호선', previous: '상왕십리', next: '청량리'};
  assert.equal(quickLabel(findFastTransfer({...from, nextLine: '수도권 경의중앙선'})), '2-3');
  assert.equal(quickLabel(findFastTransfer({...from, nextLine: '수도권 수인분당선'})), '3-1');
});

test('nothing is shown when the table cannot decide', () => {
  assert.equal(findFastTransfer({station: '철산', line: '수도권 7호선', previous: '광명사거리', next: '구로', nextLine: '수도권 1호선'}), null, '환승역이 아님');
  assert.equal(findFastTransfer({station: '가산디지털단지', line: '김포골드라인', previous: '철산', next: '구로', nextLine: '수도권 1호선'}), null, '모르는 노선');
  assert.equal(findFastTransfer({station: '가산디지털단지', line: '수도권 7호선', previous: '철산', next: '구로', nextLine: '수도권 2호선'}), null, '그 역에 없는 노선');
  assert.equal(findFastTransfer({station: '성수', line: '수도권 2호선', previous: '건대입구', next: '용답', nextLine: '수도권 2호선'}), null, '어느 칸이든 같음(All)');
  // 방향을 모르는데 방향마다 칸이 다르면 고르지 않음
  assert.equal(findFastTransfer({station: '가산디지털단지', line: '수도권 7호선', previous: '', next: '구로', nextLine: '수도권 1호선'}), null);
  // 두 줄이 서로 다른 칸을 말하면 고르지 않음
  const mixed = createFastTransfer(['가|0101|1|나|3|2|0201|다|1|1|60', '가|0101|1|나|8|1|0201|다|1|1|60', '가|0201|2|다|1|1|0101|나|1|1|60']);
  assert.equal(mixed.find({station: '가', line: '1호선', previous: '라', next: '다', nextLine: '2호선'}), null);
  // 문 번호가 1~4가 아니면 칸만
  const oddDoor = createFastTransfer(['가|0101|1|나|6|7|0201|다|1|1|60', '가|0201|2|다|1|1|0101|나|1|1|60']);
  assert.equal(quickLabel(oddDoor.find({station: '가', line: '1호선', previous: '라', next: '다', nextLine: '2호선'})), '6번째 칸');
});

const stops = names => ({stations: names.map(stationName => ({stationName}))});
const subway = (line, names) => ({trafficType: 1, sectionTime: 10, startName: names[0], endName: names.at(-1), stationCount: names.length - 1, lane: [{name: line}], passStopList: stops(names)});
const walk = minutes => ({trafficType: 3, sectionTime: minutes});
const bus = (no, names) => ({trafficType: 2, sectionTime: 10, startName: names[0], endName: names.at(-1), stationCount: names.length - 1, lane: [{busNo: no}], passStopList: stops(names)});

test('routes carry the spot on the ride that ends with a subway-to-subway transfer only', () => {
  const [route] = summarizeRoutes([{info: {totalTime: 40}, subPath: [
    walk(5), subway('수도권 7호선', ['광명사거리', '철산', '가산디지털단지']), walk(4), subway('수도권 1호선', ['가산디지털단지', '구로', '신도림']), walk(3),
  ]}], ['t']);
  const rides = route.segments.filter(segment => segment.type !== 3);
  assert.deepEqual(rides.map(ride => ride.quick && quickLabel(ride.quick)), ['4-3', undefined]);
  assert.equal(quickLine(rides), '빠른 환승 7호선 4-3');
  assert.equal(quickLine([rides[1]]), '');
  // 화면(route-view.js)은 서버 파일을 못 불러 같은 식을 따로 둠 → 두 곳이 같은지
  const rule = 'quickLabel = quick => (quick.door ? `${quick.car}-${quick.door}` : `${quick.car}번째 칸`);';
  for (const file of ['../../public/transit/route-view.js', './fast-transfer.mjs']) assert.ok(readFileSync(new URL(file, import.meta.url), 'utf8').includes(rule), file);

  const [mixed] = summarizeRoutes([{info: {totalTime: 40}, subPath: [
    subway('수도권 7호선', ['광명사거리', '철산', '가산디지털단지']), walk(4), bus('5536', ['가산디지털단지역', '구로디지털단지역']),
  ]}], ['t']);
  assert.equal(mixed.segments[0].quick, undefined, '버스로 갈아탈 때는 없음');
});
