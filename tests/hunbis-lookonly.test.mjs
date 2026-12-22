import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {collectTools, createMcpRoutes, LOOK_ONLY} from '../core/hunbis/mcp.mjs';
import {createMemory} from '../core/hunbis/memory.mjs';
import {createRecall} from '../core/hunbis/recall.mjs';
import {createMessengerRoutes} from '../core/hunbis/messenger.mjs';
import {createModules} from '../modules/index.mjs';
import {createMail} from '../core/mail/service.mjs';
import {createWork} from '../core/hunbis/work.mjs';

// 보는 도구만 쓰는 차례(하루 앱 안의 내 자료 모니터링 — core/hunbis/watch.mjs): MCP가 readOnly 표시가 없는 도구를 거절

const ENV = {OPENCLAW_GATEWAY_TOKEN: 'gw-test'};

test('MCP refuses every tool not marked readOnly while the talk is read-only', async () => {
  const db = openDb(':memory:');
  const store = createAccountStore(db);
  const user = store.createAccount({email: 'kid@example.com', name: '아이', role: 'admin', features: [], provider: 'google', subject: 'g1'});
  const ran = [];
  const modules = [{id: 'demo', routes: [], tools: [
    {name: 'look', readOnly: true, description: '보기', input: {type: 'object', properties: {}}, run: async () => { ran.push('look'); return {ok: true}; }},
    {name: 'change', description: '바꾸기', input: {type: 'object', properties: {}}, run: async () => { ran.push('change'); return {ok: true}; }},
  ]}];
  let readOnly = true;
  const [route] = createMcpRoutes({db, store, modules, talk: () => ({readOnly, conversationId: 'c'})}).filter(r => r.method === 'POST');
  const {token} = store.createDeviceToken(user.id, {name: '하루', scopes: ['hunbis']});
  const call = async name => {
    const reply = await route.handle({req: {headers: {authorization: `Bearer ${token}`}}, body: {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: {}}}});
    return (reply.body ?? reply).result;
  };
  assert.equal((await call('demo_look')).isError, undefined);
  const refused = await call('demo_change');
  assert.equal(refused.isError, true);
  assert.equal(refused.content[0].text, LOOK_ONLY);
  assert.deepEqual(ran, ['look']);
  readOnly = false;
  assert.equal((await call('demo_change')).isError, undefined);
});

test('which real tools are look-only: none that makes, changes, deletes, sends or starts work', () => {
  const db = openDb(':memory:');
  const store = createAccountStore(db);
  const dir = mkdtempSync(join(tmpdir(), 'haru-look-'));
  const messenger = createMessengerRoutes({db, env: ENV, uploadsDir: dir, log: () => {}});
  const modules = createModules({env: {}, db, accounts: {get: id => store.getAccount(id), list: () => []}, notify: async () => 0});
  const all = collectTools([...modules, createWork({messenger, env: ENV, log: () => {}}).toolModule, createMemory({db}).toolModule, createRecall({db}).toolModule, createMail({db, env: {HARU_MAIL_KEY_FILE: join(dir, 'key.json')}}).toolModule]);
  const open = all.filter(tool => tool.readOnly).map(tool => tool.fullName).sort();
  assert.deepEqual(open, ['calendar_calendars', 'calendar_events', 'calendar_lunar', 'hunbis_mail_boxes', 'hunbis_mail_read', 'hunbis_mail_search', 'hunbis_memory_list', 'hunbis_talk_read', 'hunbis_talk_search', 'hunbis_work_list',
    'schedule_briefing_list', 'schedule_list', 'schedule_watch_list', 'transit_saved_trips', 'weather_past', 'weather_weather']);
  assert.ok(all.length > open.length + 15);
  rmSync(dir, {recursive: true, force: true});
});
