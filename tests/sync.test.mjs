import test from 'node:test';
import assert from 'node:assert/strict';
import {USER_DATA_KEYS} from '../core/user-data.mjs';
import {mergeServerValues, SYNCED_KEYS} from '../public/sync.js';

// 계정별 서버 저장(public/sync.js): 서버 값과 기기 값을 맞추는 규칙

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}
const SETTINGS = 'haru-settings-v1';
const WIDGETS = 'haru-home-widgets-v1';
const TRIPS = 'commute-pilot-trips-v2';

test('the browser and the server agree on which values are stored per account', () => {
  assert.deepEqual(SYNCED_KEYS, USER_DATA_KEYS);
});

test('first login on a device moves values made before login to the account', () => {
  const storage = memoryStorage({[SETTINGS]: '{"theme":"dark"}', [TRIPS]: '[]'});
  const changed = mergeServerValues({storage, accountId: 'u1', values: {}});
  assert.equal(changed, false);
  assert.equal(storage.getItem('haru-sync-owner'), 'u1');
  assert.deepEqual(JSON.parse(storage.getItem('haru-sync-dirty')).sort(), [TRIPS, SETTINGS].sort(), '서버로 보낼 목록');
});

test('server values win over old device values, but not over changes not sent yet', () => {
  const storage = memoryStorage({
    [SETTINGS]: '{"theme":"light"}', [WIDGETS]: '[{"mine":1}]',
    'haru-sync-owner': 'u1', 'haru-sync-dirty': JSON.stringify([WIDGETS]),
  });
  const changed = mergeServerValues({storage, accountId: 'u1', values: {[SETTINGS]: '{"theme":"dark"}', [WIDGETS]: '[]'}});
  assert.equal(changed, true);
  assert.equal(storage.getItem(SETTINGS), '{"theme":"dark"}', '다른 기기에서 바꾼 설정을 받음');
  assert.equal(storage.getItem(WIDGETS), '[{"mine":1}]', '아직 못 보낸 이 기기 변경은 지키고 다시 보냄');
  assert.deepEqual(JSON.parse(storage.getItem('haru-sync-dirty')), [WIDGETS]);
  assert.equal(mergeServerValues({storage, accountId: 'u1', values: {[SETTINGS]: '{"theme":"dark"}', [WIDGETS]: '[{"mine":1}]'}}), false, '같으면 그대로');
});

test("another account's values left on a shared device are wiped, never uploaded", () => {
  const storage = memoryStorage({
    [SETTINGS]: '{"theme":"dark"}', [TRIPS]: '[{"name":"엄마 회사"}]', 'weather-cache': 'keep',
    'haru-sync-owner': 'mom', 'haru-sync-dirty': JSON.stringify([TRIPS]),
  });
  const changed = mergeServerValues({storage, accountId: 'kid', values: {[WIDGETS]: '[]'}});
  assert.equal(changed, true);
  assert.deepEqual(storage.dump(), {'weather-cache': 'keep', [WIDGETS]: '[]', 'haru-sync-owner': 'kid'});
});

test('chat room settings follow the account: old device-only values move into the synced value once', async () => {
  const {migrateOldPrefs, PREFS_KEY, readPrefs, savePref} = await import('../public/hunbis/prefs.js');
  const data = new Map([['haru-live-mode-v1', '1'], ['haru-live-voice-v1', 'sol'], ['haru-hunbis-font-v1', '3'], ['haru-voice-volume-v1', '2']]);
  const storage = {getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key)};
  migrateOldPrefs(storage);
  assert.deepEqual(readPrefs(storage), {liveMode: true, liveVoice: 'sol', font: 3, volume: 2});
  assert.deepEqual([...data.keys()], [PREFS_KEY], '예전 이름은 지움');
  // 계정 값에 이미 있는 항목은 예전 값으로 덮지 않음
  data.set('haru-live-mode-v1', '0');
  migrateOldPrefs(storage);
  assert.equal(readPrefs(storage).liveMode, true);
  savePref('liveVoice', 'cove', storage);
  assert.deepEqual(readPrefs(storage), {liveMode: true, liveVoice: 'cove', font: 3, volume: 2});
  assert.ok(SYNCED_KEYS.includes(PREFS_KEY));
});
