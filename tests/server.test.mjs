import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../server.mjs';

async function request(url, {host = 'autoapp.example', method = 'GET'} = {}) {
  const result = {};
  await handler(
    {url, method, headers: {host}},
    {
      writeHead(status, headers) { Object.assign(result, {status, headers}); },
      end(body) { result.body = body; },
    },
  );
  return result;
}

function withEnv(values, fn) {
  return async () => {
    const before = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]]));
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      await fn();
    } finally {
      for (const [k, v] of Object.entries(before)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };
}

test('Vercel entry points return JSON without listening or depending on local Host', withEnv({VERCEL: '1'}, async () => {
  const entries = ['status', 'modules', 'transit/status', 'transit/preset', 'transit/places', 'transit/route-config', 'transit/routes', 'transit/arrivals',
    'weather/status', 'weather/regions', 'weather/now', 'weather/places'];
  for (const name of entries) {
    assert.equal(typeof (await import(`../api/${name}.js`)).default, 'function', name);
  }
  const status = await request('/api/transit/status');
  assert.equal(status.status, 200);
  assert.equal(typeof JSON.parse(status.body).kakao, 'boolean');
  assert.deepEqual(JSON.parse((await request('/api/transit/preset')).body), {name: '출근', origin: '', destination: ''});
  assert.equal((await request('/api/status', {method: 'POST'})).status, 405);
  assert.equal((await request('/api/transit/places', {method: 'POST'})).status, 405);
  assert.equal((await request('/api/transit/places?q=')).status, 400);
  assert.equal((await request('/api/unknown')).status, 404);
  assert.equal((await request('/.env')).status, 404);
  assert.equal((await request('/../server.mjs')).status, 404);
  assert.equal((await request('/')).status, 200);
  assert.equal((await request('/transit/')).status, 200);
  assert.equal((await request('/transit')).status, 200);
  assert.equal((await request('/transit/app.js')).status, 200);
  // 탭 화면과 화면별 파일
  for (const path of ['/apps/', '/settings/', '/admin/', '/theme.js', '/shell.js', '/home/home.js', '/home/layout.js',
    '/home/home.css', '/apps/apps.css', '/admin/admin.css', '/transit/transit.css', '/transit/icons.js', '/transit/widgets.js']) {
    assert.equal((await request(path)).status, 200, path);
  }
  const font = await request('/fonts/kaushan-script.woff2');
  assert.equal(font.status, 200);
  assert.equal(font.headers['Content-Type'], 'font/woff2');
}));

test('module registry drives the home screen list', withEnv({VERCEL: '1'}, async () => {
  const {modules} = JSON.parse((await request('/api/modules')).body);
  assert.deepEqual(modules.map(m => m.id), ['transit', 'weather']);
  assert.equal(modules[1].hue, 'butter');
  assert.deepEqual(modules[1].widgets.map(w => w.type), ['today']);
  assert.equal(modules[0].page, '/transit/');
  assert.equal(typeof modules[0].name, 'string');
  // 기능 색·아이콘·위젯 목록은 모듈 정의에서 옵니다.
  assert.equal(modules[0].hue, 'sky');
  assert.match(modules[0].icon, /^<[a-z]/);
  assert.deepEqual(modules[0].widgets.map(w => w.type), ['commute', 'shortcuts']);
}));

test('local execution rejects other Hosts unless allowed', withEnv({VERCEL: undefined, PORT: undefined, ALLOWED_HOSTS: undefined}, async () => {
  assert.equal((await request('/api/status')).status, 403);
  assert.equal((await request('/', {host: '127.0.0.1:4317'})).status, 200);
  process.env.ALLOWED_HOSTS = 'minipc.example:4317, 127.0.0.1:4317';
  assert.equal((await request('/api/status', {host: 'minipc.example:4317'})).status, 200);
  assert.equal((await request('/api/status', {host: 'localhost:4317'})).status, 403);
}));

test('route search and arrivals work across fresh server modules', withEnv({ODSAY_API_KEY: 'test-odsay', SEOUL_SUBWAY_API_KEY: 'test-subway', ROUTE_TOKEN_SECRET: undefined}, async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = new URL(input);
    if (url.hostname === 'api.odsay.com') {
      return {ok: true, json: async () => ({result: {path: [{info: {totalTime: 20}, subPath: [{trafficType: 1, startName: '시청', endName: '영등포', lane: [{subwayCode: 1, subwayCityCode: 1000}], passStopList: {stations: [{stationName: '시청'}, {stationName: '서울역'}]}}]}]}})};
    }
    if (url.hostname === 'swopenapi.seoul.go.kr') {
      return {ok: true, json: async () => ({realtimeArrivalList: [{subwayId: '1001', statnNm: '시청', trainLineNm: '인천행 - 서울방면', arvlCd: '99', arvlMsg2: '3분 후'}]})};
    }
    throw Error('Unexpected upstream');
  };
  try {
    const first = await import('../server.mjs?instance=first');
    const routes = await first.api(new URL('http://localhost/api/transit/routes?sx=126&sy=37&ex=127&ey=38'));
    const second = await import('../server.mjs?instance=second');
    const arrivals = await second.api(new URL('http://localhost/api/transit/arrivals?' + new URLSearchParams({route: routes.routes[0].arrivalToken})));
    assert.equal(arrivals.groups[0].items[0].status, 'ok');
    assert.equal(arrivals.groups[0].items[0].arrivals[0].message, '3분 후');
  } finally {
    globalThis.fetch = originalFetch;
  }
}));
