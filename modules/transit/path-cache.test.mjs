import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTransitModule} from './index.mjs';
import {createPathCache, TTL_MS} from './path-cache.mjs';

// ODsay는 하루 30회: 같은 구간 경로는 12시간 다시 쓰고(서버를 다시 켜도), ↻(fresh)만 새로 받음

const odsayPath = {info: {totalTime: 12, totalWalkTime: 7, payment: 1500}, subPath: [{trafficType: 3, sectionTime: 3}, {trafficType: 2, sectionTime: 5, startName: '강남역', endName: '회사앞', lane: [{busNo: '서초03', busProviderCode: 10, busLocalBlID: '1'}], startArsID: '22-001', startLocalStationID: '1'}, {trafficType: 3, sectionTime: 4}]};

test('a leg is fetched once for 12 hours, the refresh button fetches again, failures are not kept', async () => {
  let calls = 0, clock = 0, fail = false;
  const fetchJson = async () => { calls++; return fail ? {error: [{code: '429', message: 'Daily quota exceeded'}]} : {result: {path: [odsayPath]}}; };
  const module = createTransitModule({env: {ODSAY_API_KEY: 'test-only'}, fetchJson, now: () => clock});
  const search = params => module.routes.find(r => r.path === 'routes').handle({url: new URL('http://haru/?' + new URLSearchParams(params))});
  const trip = {sx: '126.86', sy: '37.47', ex: '127.04', ey: '37.48'};
  const [a, b] = await Promise.all([search(trip), search(trip)]);
  assert.equal(calls, 1, '동시에 온 같은 검색도 한 번');
  assert.ok(a.routes[0].arrivalToken && b.routes[0].arrivalToken, '실시간 조회 토큰은 매번 붙음');
  clock += TTL_MS - 1000; await search(trip); assert.equal(calls, 1, '12시간 안엔 다시 씀');
  await search({...trip, fresh: '1'}); assert.equal(calls, 2, '↻는 새로 받음');
  clock += TTL_MS; fail = true;
  await assert.rejects(search(trip), /한도/);
  fail = false; await search(trip); assert.equal(calls, 4, '실패는 저장하지 않음');
});

test('saved legs survive a server restart through the cache file, old ones are dropped', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'haru-route-cache-'));
  const file = join(dir, 'route-cache.json');
  try {
    let clock = 1000;
    const log = {warn: () => {}};
    const first = createPathCache({file, now: () => clock, log});
    await first.get('a>b', async () => [odsayPath]);
    await new Promise(r => setTimeout(r, 2200)); // 파일 쓰기는 2초 모아서
    assert.ok(readFileSync(file, 'utf8').includes('서초03'));
    let fetched = 0;
    const again = createPathCache({file, now: () => clock, log});
    assert.equal((await again.get('a>b', async () => { fetched++; return []; }))[0].info.totalTime, 12);
    assert.equal(fetched, 0, '다시 켜도 ODsay를 부르지 않음');
    clock += TTL_MS;
    assert.equal(createPathCache({file, now: () => clock, log}).size(), 0, '12시간 지난 것은 읽지 않음');
    assert.equal(createPathCache({file: join(dir, 'missing', 'x.json'), log}).size(), 0, '파일이 없으면 빈 채로');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
