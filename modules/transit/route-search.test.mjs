import test from 'node:test';
import assert from 'node:assert/strict';
import {searchRoutes} from '../../public/transit/route-search.js';

const reply = (data, ok = true) => ({ok, json: async () => data});

test('route search asks only our server, never the provider directly', async () => {
  const calls = [];
  const result = await searchRoutes({sx: '126', sy: '37', ex: '127', ey: '38'}, async url => {
    calls.push(String(url));
    return reply({routes: [{id: 0}], fetchedAt: 'now'});
  });
  assert.deepEqual(calls, ['/api/transit/routes?sx=126&sy=37&ex=127&ey=38']);
  assert.equal(result.routes.length, 1);
});

test('route search shows the server message on failure and a fallback on unreadable replies', async () => {
  await assert.rejects(searchRoutes({}, async () => reply({error: '경로를 찾지 못했습니다.'}, false)), /경로를 찾지 못했습니다/);
  await assert.rejects(searchRoutes({}, async () => ({ok: false, json: async () => { throw new Error('html'); }})), /경로 응답을 읽지 못했습니다/);
});
