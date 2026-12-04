import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../core/app.mjs';
import {createAccountStore} from '../core/account-store.mjs';
import {createAuth} from '../core/auth/routes.mjs';
import {openDb} from '../core/db.mjs';
import {ApiError} from '../core/errors.mjs';
import {createMcpRoutes, MCP_INSTRUCTIONS} from '../core/hunbis/mcp.mjs';
import {createSettingsStore} from '../core/settings-store.mjs';

// 훈비스(오픈클로)용 MCP 서버: 기기 토큰 인증, 기능 권한에 따른 도구 목록, 도구 호출

const HOST = 'haru.example';
const ENV = {GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret', HARU_ADMIN_EMAIL: 'owner@example.com', ALLOWED_HOSTS: HOST};

function setup() {
  const db = openDb(':memory:');
  const modules = [
    {id: 'transit', routes: [], tools: [
      {name: 'saved_trips', description: '저장한 길', input: {type: 'object', properties: {}},
        run: async ({userData}) => ({trips: (userData('commute-pilot-trips-v2') || []).map(t => t.name)})},
      {name: 'routes', description: '경로', input: {type: 'object', properties: {}},
        run: async () => { throw new ApiError(404, '출발지를 찾지 못했어요.'); }},
    ]},
    {id: 'weather', routes: [], tools: [
      {name: 'weather', description: '날씨', input: {type: 'object', properties: {}},
        run: async () => { throw new Error('upstream https://secret.example/?key=abc failed'); }},
    ]},
  ];
  const auth = createAuth({db, env: ENV, moduleIds: modules.map(m => m.id)});
  const app = createApp({modules, env: ENV, auth, routes: createMcpRoutes({db, store: auth.store, modules})});
  const store = createAccountStore(db);
  const owner = store.createAccount({email: 'owner@example.com', name: '주인', role: 'admin', features: [], provider: 'google', subject: 'g0'});
  const user = store.createAccount({email: 'kid@example.com', name: '아이', role: 'member', features: ['transit', 'hunbis'], provider: 'google', subject: 'g1'});
  return {db, app, store, user, by: {by: owner.id}};
}

async function rpc(app, token, body) {
  const chunks = [Buffer.from(JSON.stringify(body))];
  const req = {
    url: '/api/mcp', method: 'POST',
    headers: {host: HOST, 'content-type': 'application/json', ...(token ? {authorization: `Bearer ${token}`} : {})},
    async *[Symbol.asyncIterator]() { yield* chunks; },
  };
  const result = {};
  await app.handler(req, {writeHead(status) { result.status = status; }, end(text) { result.body = text ? JSON.parse(text) : null; }});
  return result;
}

test('only a live hunbis token of an account with hunbis permission may connect', async () => {
  const {app, store, user, by} = setup();
  const ping = {jsonrpc: '2.0', id: 1, method: 'ping'};
  assert.equal((await rpc(app, null, ping)).status, 401);
  assert.equal((await rpc(app, 'haru_wrong', ping)).status, 401);

  const siriOnly = store.createDeviceToken(user.id, {name: '시리', scopes: ['siri']});
  assert.equal((await rpc(app, siriOnly.token, ping)).status, 401, '훈비스 권한 없는 토큰');

  const {id, token} = store.createDeviceToken(user.id, {name: '훈비스', scopes: ['hunbis']});
  assert.equal((await rpc(app, token, ping)).status, 200);

  store.updateAccount(user.id, {features: ['transit']}, by);
  assert.equal((await rpc(app, token, ping)).status, 401, '관리자가 훈비스를 끄면 바로 막힘');
  store.updateAccount(user.id, {features: ['transit', 'hunbis']}, by);
  store.revokeDeviceToken(user.id, id);
  assert.equal((await rpc(app, token, ping)).status, 401, '끊은 토큰');
});

test('handshake falls back from server/discover to initialize and lists only permitted tools', async () => {
  const {app, store, user, by} = setup();
  const {token} = store.createDeviceToken(user.id, {name: '훈비스', scopes: ['hunbis']});

  const discover = await rpc(app, token, {jsonrpc: '2.0', id: 1, method: 'server/discover', params: {}});
  assert.equal(discover.body.error.code, -32601, '모르는 방식이라고 답해야 initialize로 다시 연결');

  const init = await rpc(app, token, {jsonrpc: '2.0', id: 2, method: 'initialize', params: {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'openclaw'}}});
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  assert.equal(init.body.result.instructions, MCP_INSTRUCTIONS);
  assert.ok(MCP_INSTRUCTIONS.length <= 2000);

  assert.equal((await rpc(app, token, {jsonrpc: '2.0', method: 'notifications/initialized'})).status, 202);

  const list = await rpc(app, token, {jsonrpc: '2.0', id: 3, method: 'tools/list'});
  assert.deepEqual(list.body.result.tools.map(t => t.name), ['transit_saved_trips', 'transit_routes'], '날씨 기능 권한이 없으면 날씨 도구도 없음');
  assert.deepEqual(list.body.result.tools[0].inputSchema, {type: 'object', properties: {}});
});

test('tools run with the caller\'s own saved data, and errors never leak internals', async () => {
  const {db, app, store, user, by} = setup();
  const {token} = store.createDeviceToken(user.id, {name: '훈비스', scopes: ['hunbis']});
  createSettingsStore(db).set(user.id, 'commute-pilot-trips-v2', JSON.stringify([{name: '학교'}]));
  const call = (name, id = 9) => rpc(app, token, {jsonrpc: '2.0', id, method: 'tools/call', params: {name, arguments: {}}});

  assert.deepEqual(JSON.parse((await call('transit_saved_trips')).body.result.content[0].text), {trips: ['학교']});

  const userError = (await call('transit_routes')).body.result;
  assert.equal(userError.isError, true);
  assert.equal(userError.content[0].text, '출발지를 찾지 못했어요.');

  const blocked = (await call('weather_weather')).body.result;
  assert.equal(blocked.isError, true, '권한 없는 기능의 도구는 이름을 알아도 못 부름');

  store.updateAccount(user.id, {features: ['transit', 'weather', 'hunbis']}, by);
  const hidden = (await call('weather_weather')).body.result;
  assert.equal(hidden.isError, true);
  assert.doesNotMatch(hidden.content[0].text, /secret|key=/, '내부 오류 문구(키·주소)는 넘기지 않음');
});
