import test from 'node:test';
import assert from 'node:assert/strict';
import {openDb} from '../core/db.mjs';
import {createPrefetcher} from '../core/hunbis/prefetch.mjs';
import {routePlan} from '../modules/transit/tools.mjs';
import {weatherPrefetch, weatherTools} from '../modules/weather/tools.mjs';

// 미리 챙기기: 질문에 맞는 하루 기능 자료를 먼저 받아 하루에게 질문과 함께 보냄 (core/hunbis/prefetch.mjs, 도구의 prefetch)

const account = (features = ['weather', 'transit'], role = 'member') => ({id: 'u1', status: 'active', role, features});
const quiet = {log() {}};

test('tools whose prefetch matches run together; others, forbidden, failed or slow ones are left out', async () => {
  const ran = [];
  const tool = (name, prefetch, run) => ({name, prefetch, run: async input => { ran.push(name); return run(input); }});
  const modules = [
    {id: 'weather', tools: [tool('weather', ({text}) => (text.includes('날씨') ? {} : null), async () => ({sky: '맑음'}))]},
    {id: 'transit', tools: [
      tool('routes', ({text}) => (text.includes('버스') ? {trip: '출근'} : null), async ({args}) => ({trip: args.trip, minutes: 30})),
      tool('slow', ({text}) => (text.includes('버스') ? {} : null), () => new Promise(resolve => setTimeout(resolve, 200))),
      tool('broken', ({text}) => (text.includes('버스') ? {} : null), async () => { throw new Error('키 abc 실패'); }),
      {name: 'plain', run: async () => ({})},
    ]},
    {id: 'secret', tools: [tool('x', () => ({}), async () => ({no: 1}))]},
  ];
  const prefetch = createPrefetcher({db: openDb(':memory:'), modules, timeoutMs: 50, now: () => new Date('2026-12-07T00:05:00Z'), log: quiet});
  assert.equal(prefetch.enabled, true);
  const hint = await prefetch.gather(account(), '날씨 좋으면 버스 타고 갈까');
  assert.match(hint, /^\[하루 앱 자료\] .*\(09:05 기준/);
  assert.match(hint, /- weather_weather \{\} → \{"sky":"맑음"\}/);
  assert.match(hint, /- transit_routes \{"trip":"출근"\} → \{"trip":"출근","minutes":30\}/);
  assert.ok(!hint.includes('transit_slow') && !hint.includes('transit_broken') && !hint.includes('abc'), '느리거나 실패한 도구·오류 내용은 빠짐');
  assert.ok(!ran.includes('x'), '권한 없는 기능은 돌리지 않음');
  assert.equal(await prefetch.gather(account(['weather']), '버스 언제 와'), '', '교통 권한이 없으면 아무것도 안 챙김');
  assert.equal(await prefetch.gather(account(), '안녕'), '');
});

test('warm runs the tools that name what to fetch on wake, only for features the account can use', async () => {
  const ran = [];
  const modules = [
    {id: 'weather', tools: [{name: 'weather', warm: () => ({}), run: async ({args}) => { ran.push(['weather', args]); return {}; }}]},
    {id: 'transit', tools: [
      {name: 'routes', warm: () => null, run: async () => { ran.push(['routes']); }},
      {name: 'broken', warm: () => ({}), run: async () => { throw new Error('실패'); }},
    ]},
    {id: 'secret', tools: [{name: 'x', warm: () => ({}), run: async () => { ran.push(['x']); }}]},
  ];
  const logs = [];
  const prefetch = createPrefetcher({db: openDb(':memory:'), modules, timeoutMs: 50, log: {log: line => logs.push(line)}});
  assert.equal(await prefetch.warm(account()), 2, '날씨와 실패하는 도구 (null을 준 도구·권한 없는 기능은 안 돌림)');
  assert.deepEqual(ran, [['weather', {}]]);
  assert.match(logs[0], /^깨울 때 미리 받기: weather_weather \d+ms, transit_broken 실패/);
  assert.equal(await prefetch.warm(account(['transit'])), 1);
});

test('the weather tool warms the saved place on wake', () => {
  const [tool] = weatherTools({findPlace: async () => null, current: async () => ({})});
  assert.deepEqual(tool.warm({userData: () => null}), {});
});

test('weather prefetch: weather words, the place right before them, else the saved place', () => {
  const userData = () => [{name: '광명동굴', lat: 1, lon: 2}];
  const plan = text => weatherPrefetch({text, userData});
  assert.equal(plan('점심 뭐 먹지'), null);
  assert.deepEqual(plan('오늘 날씨 어때?'), {});
  assert.deepEqual(plan('우산 챙겨야 해?'), {});
  assert.deepEqual(plan('내일 부산 날씨'), {place: '부산'});
  assert.deepEqual(plan('서울 중구 날씨'), {place: '서울 중구'});
  assert.deepEqual(plan('이번 주말 제주도 날씨'), {place: '제주도'});
  assert.deepEqual(plan('부산은 미세먼지 어때'), {place: '부산'});
  assert.deepEqual(plan('하루야 날씨'), {});
  assert.deepEqual(plan('부산 가는데 날씨 어때'), {}, '지역을 확실히 못 정하면 저장한 지역');
  assert.deepEqual(plan('광명동굴 날씨'), {}, '저장한 첫 지역이면 저장된 위치 그대로');
  // 시리 실제 질문(12-07): 잇는 말·요일을 지역으로 알아들으면 엉뚱한 곳을 찾고 깨울 때 받아 둔 날씨도 못 씀
  assert.deepEqual(plan('오늘 하고 내일 날씨 비교해줘'), {});
  assert.deepEqual(plan('오늘이랑 내일 날씨'), {});
  assert.deepEqual(plan('그럼 수요일날 날씨는 어때'), {});
  assert.deepEqual(plan('토요일 날씨'), {});
  assert.deepEqual(plan('금요일에 부산 날씨'), {place: '부산'});
  assert.deepEqual(plan('서울하고 부산 날씨 비교해줘'), {place: '부산'}, '두 곳이면 가까운 쪽만 (나머지는 하루가 직접)');
  // 이어 묻기: '이번 질문 + 앞 질문'으로 붙여 봄 → 부탁하는 말(해줘·알려줘)은 지역이 아님
  assert.deepEqual(plan('오늘이랑 비교해줘 어제 날씨 알려줘'), {});
  assert.deepEqual(plan('부산은? 내일 날씨 어때'), {place: '부산'});
  assert.deepEqual(plan('토요일은? 내일 날씨 어때'), {});
  assert.deepEqual(plan('동해 날씨'), {place: '동해'});
});

test('a short follow-up without feature words is read together with the previous question', async () => {
  const seen = [];
  const modules = [{id: 'weather', tools: [{name: 'weather', prefetch: ({text}) => { seen.push(text); return text.includes('날씨') ? {} : null; }, run: async () => ({sky: '비'})}]}];
  const prefetch = createPrefetcher({db: openDb(':memory:'), modules, log: quiet});
  assert.match(await prefetch.gather(account(), '오늘이랑 비교해줘', {previous: '어제 날씨 알려줘'}), /weather_weather/);
  assert.deepEqual(seen, ['오늘이랑 비교해줘', '오늘이랑 비교해줘 어제 날씨 알려줘']);
  assert.equal(await prefetch.gather(account(), '오늘이랑 비교해줘'), '', '앞 질문이 없으면 안 챙김');
  assert.equal(await prefetch.gather(account(), '그건 그렇고 겨울에 먹기 좋은 제철 과일이랑 채소 좀 추천해 줄래', {previous: '어제 날씨'}), '', '긴 말은 새 이야기');
});

test('transit prefetch: from and to first, then a saved trip name, else just the saved list', () => {
  const userData = () => [{name: '출근', origin: {}, destination: {}}, {name: '집', origin: {}, destination: {}}];
  const plan = text => routePlan({text, userData});
  assert.deepEqual(plan('하루야 내일 아침 광명역에서 시청까지 어떻게 가?'), {from: '광명역', to: '시청'});
  assert.deepEqual(plan('강남역에서 판교 가는 버스 있어?'), {from: '강남역', to: '판교'});
  assert.deepEqual(plan('을지로입구역에서 을지로3가까지'), {from: '을지로입구역', to: '을지로3가'});
  assert.deepEqual(plan('광명역에서 을지로로 가는 지하철'), {from: '광명역', to: '을지로'});
  assert.deepEqual(plan('서울 중구에서 광명시청까지'), {from: '서울 중구', to: '광명시청'});
  assert.deepEqual(plan('출근길 버스 언제 와'), {trip: '출근'});
  assert.equal(plan('집에 가는 길'), null, '한 글자 길 이름은 아무 말에나 걸려서 안 씀');
  assert.equal(plan('회사에서 밥 먹었어'), null);
});
