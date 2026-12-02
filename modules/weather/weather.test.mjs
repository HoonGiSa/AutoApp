import test from 'node:test';
import assert from 'node:assert/strict';
import {toGrid, inKorea} from './grid.mjs';
import {condition, itemsOf, minMaxBase, ncstBase, summarize, ultraFcstBase, villageBase} from './forecast.mjs';
import {createWeatherModule} from './index.mjs';

// 한국 시각을 UTC 밀리초로 (예: kst('2026-12-02T14:20'))
const kst = text => Date.parse(text + ':00+09:00');

test('lat/lon converts to the KMA forecast grid', () => {
  assert.deepEqual(toGrid(37.5635694, 126.9800083), {nx: 60, ny: 127}); // 서울 중구 (기상청 예시)
  assert.deepEqual(toGrid(37.4786, 126.8646), {nx: 58, ny: 125}); // 광명
  assert.equal(inKorea(37.5, 127), true);
  assert.equal(inKorea(35.68, 139.76), false); // 도쿄
});

test('base times leave room for KMA publishing delays', () => {
  assert.deepEqual(ncstBase(kst('2026-12-02T14:20')), {base_date: '20261202', base_time: '1300'});
  assert.deepEqual(ncstBase(kst('2026-12-02T14:50')), {base_date: '20261202', base_time: '1400'});
  assert.deepEqual(ncstBase(kst('2026-12-03T00:10')), {base_date: '20261202', base_time: '2300'});
  assert.deepEqual(ultraFcstBase(kst('2026-12-02T14:40')), {base_date: '20261202', base_time: '1330'});
  assert.deepEqual(ultraFcstBase(kst('2026-12-02T14:55')), {base_date: '20261202', base_time: '1430'});
  assert.deepEqual(villageBase(kst('2026-12-02T14:20')), {base_date: '20261202', base_time: '1400'});
  assert.deepEqual(villageBase(kst('2026-12-02T14:10')), {base_date: '20261202', base_time: '1100'});
  assert.deepEqual(villageBase(kst('2026-12-02T01:00')), {base_date: '20261201', base_time: '2300'});
  assert.deepEqual(minMaxBase(kst('2026-12-02T09:00')), {base_date: '20261202', base_time: '0200'});
  assert.deepEqual(minMaxBase(kst('2026-12-02T02:00')), {base_date: '20261201', base_time: '2300'});
});

test('precipitation type wins over sky condition', () => {
  assert.deepEqual(condition(0, 1), {condition: 'clear', label: '맑음'});
  assert.deepEqual(condition(0, 4), {condition: 'cloudy', label: '흐림'});
  assert.deepEqual(condition(1, 1), {condition: 'rain', label: '비'});
  assert.deepEqual(condition(3, 4), {condition: 'snow', label: '눈'});
});

test('KMA result codes are checked', () => {
  assert.deepEqual(itemsOf({response: {header: {resultCode: '03'}}}), []);
  assert.throws(() => itemsOf({response: {header: {resultCode: '30'}}}), /코드 30/);
  assert.throws(() => itemsOf({}), /형식/);
});

const ncst = [['T1H', '3.4'], ['REH', '55'], ['WSD', '2.1'], ['RN1', '0'], ['PTY', '0']]
  .map(([category, obsrValue]) => ({baseDate: '20261202', baseTime: '1400', category, obsrValue}));
const fcst = (date, time, values) => Object.entries(values).map(([category, fcstValue]) => ({fcstDate: date, fcstTime: time, category, fcstValue}));
const ultra = [
  ...fcst('20261202', '1500', {T1H: '4', SKY: '1', PTY: '0'}),
  ...fcst('20261202', '1600', {T1H: '3', SKY: '3', PTY: '0'}),
  ...fcst('20261202', '1700', {T1H: '2', SKY: '4', PTY: '1'}),
];
const village = [
  ...fcst('20261202', '1500', {POP: '20'}),
  ...fcst('20261202', '1800', {POP: '60'}),
  ...fcst('20261203', '0600', {POP: '90', TMN: '-2.0'}),
];
const minMax = [
  ...fcst('20261202', '0600', {TMN: '-3.0', POP: '0'}),
  ...fcst('20261202', '1500', {TMX: '6.0', POP: '10'}),
];

test('forecast responses are summarized for the screen', () => {
  const summary = summarize({ncst, ultra, village, minMax, today: '20261202'});
  assert.deepEqual(summary.now, {temp: 3.4, humidity: 55, wind: 2.1, rain1h: 0, condition: 'clear', label: '맑음', mood: 'clear'});
  assert.deepEqual(summary.today, {min: -3, max: 6, pop: 60}); // 내일 강수확률 90은 빼고 오늘 것만
  assert.deepEqual(summary.hourly.map(h => `${h.time} ${h.temp} ${h.label}`), ['15:00 4 맑음', '16:00 3 구름많음', '17:00 2 비']);
  assert.equal(summary.observedAt, '2026-12-02T14:00:00+09:00');
});

test('today min/max are corrected by observed and hourly temperatures', () => {
  // 지금 16°인데 새벽 예보 최고는 14°, 밤 예보 기온은 새벽 최저(4°)보다 낮은 2°인 날
  const warm = ncst.map(item => (item.category === 'T1H' ? {...item, obsrValue: '16'} : item));
  const village = [
    ...fcst('20261202', '1800', {TMP: '9', POP: '20'}),
    ...fcst('20261202', '2300', {TMP: '2', POP: '10'}),
    ...fcst('20261203', '0600', {TMP: '-5', TMN: '-5'}), // 내일 값은 빼야 함
  ];
  const forecastOnly = [...fcst('20261202', '0600', {TMN: '4'}), ...fcst('20261202', '1500', {TMX: '14'})];
  const summary = summarize({ncst: warm, ultra, village, minMax: forecastOnly, today: '20261202'});
  assert.deepEqual([summary.today.min, summary.today.max], [2, 16]);

  // 관측·예보가 모두 예보 최저·최고 안쪽이면 예보값 그대로
  const mild = summarize({ncst, ultra, village: [], minMax, today: '20261202'});
  assert.deepEqual([mild.today.min, mild.today.max], [-3, 6]);
});

test('weather API uses the grid, caches per grid and hides key errors', async () => {
  const calls = [];
  const fetchJson = async url => {
    calls.push(url);
    const op = url.pathname.split('/').at(-1);
    const items = {getUltraSrtNcst: ncst, getUltraSrtFcst: ultra, getVilageFcst: url.searchParams.get('base_time') === '0200' ? minMax : village}[op];
    return {response: {header: {resultCode: '00'}, body: {items: {item: items}}}};
  };
  const weather = createWeatherModule({env: {KMA_API_KEY: 'test%2Bkey'}, fetchJson, now: () => kst('2026-12-02T14:50')});
  const now = weather.routes.find(r => r.path === 'now').handle;

  const result = await now({url: new URL('http://x/api/weather/now?region=seoul-jung')});
  assert.equal(result.place, '서울 중구');
  assert.equal(result.now.temp, 3.4);
  assert.equal(result.today.max, 6);
  assert.equal(calls.length, 4); // 실황, 초단기예보, 단기예보(14시), 단기예보(02시, 최저·최고)
  assert.equal(calls[0].searchParams.get('nx'), '60');
  assert.equal(calls[0].searchParams.get('serviceKey'), 'test+key');

  await now({url: new URL('http://x/api/weather/now?lat=37.56&lon=126.99')}); // 같은 격자 → 캐시
  assert.equal(calls.length, 4);

  await assert.rejects(now({url: new URL('http://x/api/weather/now?region=nowhere')}), {status: 400});
  await assert.rejects(now({url: new URL('http://x/api/weather/now?lat=35.68&lon=139.76')}), {status: 400});
  await assert.rejects(now({url: new URL('http://x/api/weather/now')}), {status: 400});

  const broken = createWeatherModule({env: {KMA_API_KEY: 'k'}, fetchJson: async () => { throw new SyntaxError('Unexpected token <'); }});
  await assert.rejects(broken.routes.find(r => r.path === 'now').handle({url: new URL('http://x/?region=busan')}),
    error => error.status === 502 && /KMA_API_KEY/.test(error.message) && !/token/.test(error.message));

  const noKey = createWeatherModule({env: {}, fetchJson});
  await assert.rejects(noKey.routes.find(r => r.path === 'now').handle({url: new URL('http://x/?region=busan')}), {status: 503});
  assert.deepEqual(await noKey.routes.find(r => r.path === 'status').handle({}), {kma: false});
});

test('weather place search uses address first, then keywords, inside Korea only', async () => {
  const calls = [];
  const fetchJson = async (url, headers) => {
    calls.push({kind: url.pathname.split('/').at(-1), auth: headers.Authorization});
    if (url.pathname.endsWith('address.json')) {
      return {documents: [{address_name: '경기 광명시 철산동', x: '126.8661', y: '37.4762'}]};
    }
    return {documents: [
      {place_name: '철산역 7호선', road_address_name: '경기 광명시 철산로 13', x: '126.86601', y: '37.47622'},
      {place_name: '도쿄 어딘가', road_address_name: '일본', x: '139.7', y: '35.6'},
      {address_name: '경기 광명시 철산동', x: '126.8661', y: '37.4762'}, // 주소 결과와 중복
    ]};
  };
  const weather = createWeatherModule({env: {KMA_API_KEY: 'k', KAKAO_REST_API_KEY: 'kakao'}, fetchJson});
  const {places} = await weather.routes.find(r => r.path === 'places').handle({url: new URL('http://x/api/weather/places?q=철산')});
  assert.deepEqual(calls.map(c => c.kind), ['address.json', 'keyword.json']);
  assert.equal(calls[0].auth, 'KakaoAK kakao');
  assert.deepEqual(places, [
    {name: '경기 광명시 철산동', address: '경기 광명시 철산동', lat: 37.4762, lon: 126.8661},
    {name: '철산역 7호선', address: '경기 광명시 철산로 13', lat: 37.4762, lon: 126.866},
  ]);
  await assert.rejects(weather.routes.find(r => r.path === 'places').handle({url: new URL('http://x/api/weather/places?q=')}), {status: 400});
});
