import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiError} from '../../core/errors.mjs';
import {createPastService, kstDate, nearestStation, phenomena, summarizeDay} from './past.mjs';
import {pastPrefetch, weatherPrefetch, weatherTools} from './tools.mjs';

// 지난 날씨: 기상청 지상관측(ASOS) 일자료 → 하루 도구 weather_past (날씨 화면은 그대로)

// 실제 응답 한 줄 (2026-12-06 서울, 필요한 칸만)
const ITEM = {stnId: '108', stnNm: '서울', tm: '2026-12-06', avgTa: '10.8', minTa: '8.4', minTaHrmt: '0315', maxTa: '12.4', maxTaHrmt: '1625',
  sumRnDur: '6.17', sumRn: '1.8', maxInsWs: '11.4', avgWs: '4.4', avgRhm: '78.8', avgTca: '8.5', sumSsHr: '0.0', ddMefs: '', ddMes: '',
  iscs: '-{비}-{비}{강도0}0300-0540. {비}0655-0725.'};
const NOW = Date.parse('2026-12-07T10:00:00Z'); // 한국 19시

test('the nearest observation station is picked by distance', () => {
  assert.equal(nearestStation(37.478, 126.864).name, '서울', '광명');
  assert.equal(nearestStation(35.16, 129.06).name, '부산');
  assert.equal(nearestStation(33.45, 126.56).name, '제주');
  assert.equal(nearestStation(37.27, 127.0).name, '수원');
});

test('a day of observations becomes a short summary without empty values', () => {
  assert.deepEqual(phenomena(ITEM.iscs), ['비']);
  assert.deepEqual(summarizeDay(ITEM), {
    date: '2026-12-06', avgTemp: 10.8, minTemp: 8.4, minAt: '03:15', maxTemp: 12.4, maxAt: '16:25', rainMm: 1.8, rainHours: 6.17,
    humidity: 78.8, windAvg: 4.4, windMax: 11.4, cloud: 8.5, sunHours: 0, weather: ['비'],
  });
  assert.equal(summarizeDay({tm: '2026-12-01', sumRn: ''}).rainMm, 0, '비가 안 오면 강수량 칸이 비어 옴');
});

test('the service asks once per station and period, and explains a missing approval', async () => {
  const urls = [];
  const fetchJson = async url => { urls.push(url); return {response: {header: {resultCode: '00'}, body: {items: {item: [ITEM]}}}}; };
  const service = createPastService({fetchJson, now: () => NOW});
  const [a, b] = await Promise.all([service.days('k', 108, '2026-12-06', '2026-12-06'), service.days('k', 108, '2026-12-06', '2026-12-06')]);
  assert.equal(urls.length, 1, '받는 중인 요청도 이어받음');
  assert.equal(a, b);
  assert.equal(urls[0].searchParams.get('startDt'), '20261206');
  assert.equal(urls[0].searchParams.get('stnIds'), '108');
  assert.equal(urls[0].searchParams.get('dateCd'), 'DAY');

  const xml = createPastService({fetchJson: async () => { throw new SyntaxError('xml'); }});
  await assert.rejects(xml.days('k', 108, '2026-12-06', '2026-12-06'), error => error instanceof ApiError && /활용 승인/.test(error.message) && !error.message.includes('k'));
  const none = createPastService({fetchJson: async () => ({response: {header: {resultCode: '03'}}})});
  assert.deepEqual(await none.days('k', 108, '2026-12-06', '2026-12-06'), []);
});

test('past questions prefetch observations; forecasts only when today or later is asked too', () => {
  const userData = () => [{name: '광명동굴', lat: 1, lon: 2}];
  assert.equal(kstDate(NOW, -1), '2026-12-06');
  assert.deepEqual(pastPrefetch({text: '어제 날씨 알려줘', userData, now: NOW}), {from: '2026-12-06'});
  assert.deepEqual(pastPrefetch({text: '그저께 부산 날씨', userData, now: NOW}), {place: '부산', from: '2026-12-05'});
  assert.deepEqual(pastPrefetch({text: '어제 비 얼마나 왔어', userData, now: NOW}), {from: '2026-12-06'});
  assert.equal(pastPrefetch({text: '오늘 날씨', userData, now: NOW}), null);
  assert.equal(weatherPrefetch({text: '어제 날씨 알려줘', userData}), null, '지난 날만 물으면 예보는 안 챙김');
  assert.deepEqual(weatherPrefetch({text: '어제랑 오늘 날씨 비교해줘', userData}), {});
});

test('weather_past checks dates and answers with the nearest station', async () => {
  const asked = [];
  const tools = weatherTools({
    findPlace: async () => ({name: '부산역', y: '35.115', x: '129.04'}),
    current: async () => ({}),
    past: async args => { asked.push(args); return {station: '부산 관측소 (약 1km)', days: [{date: args.from}]}; },
    now: () => NOW,
  });
  const past = tools.find(t => t.name === 'past');
  assert.deepEqual(past.warm({}), {from: '2026-12-06'}, '깨울 때 어제 값을 받아 둠');
  const userData = () => [{name: '광명동굴', lat: 37.43, lon: 126.87}];
  const result = await past.run({args: {from: '2026-12-06'}, userData});
  assert.deepEqual(result, {place: '광명동굴', source: '기상청 지상관측(ASOS)', station: '부산 관측소 (약 1km)', days: [{date: '2026-12-06'}]});
  assert.deepEqual(asked[0], {lat: 37.43, lon: 126.87, from: '2026-12-06', to: '2026-12-06'});
  await past.run({args: {place: '부산역', from: '2026-12-01', to: '2026-12-03'}, userData});
  assert.deepEqual(asked[1], {lat: 35.115, lon: 129.04, from: '2026-12-01', to: '2026-12-03'});
  await assert.rejects(past.run({args: {from: '2026-12-07'}, userData}), /어제\(2026-12-06\)까지/);
  await assert.rejects(past.run({args: {from: '12월 6일'}, userData}), /YYYY-MM-DD/);
  await assert.rejects(past.run({args: {from: '2026-10-01', to: '2026-12-06'}, userData}), /31일/);
});
