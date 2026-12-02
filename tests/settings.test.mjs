import test from 'node:test';
import assert from 'node:assert/strict';
import {readSettings, saveSettings} from '../public/settings.js';

function memory(initial = {}) {
  const data = {...initial};
  return {data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }};
}

test('settings default to light theme with notifications off', () => {
  assert.deepEqual(readSettings(memory()), {theme: 'light', notifications: false});
  assert.deepEqual(readSettings(memory({'haru-settings-v1': 'not json'})), {theme: 'light', notifications: false});
  assert.deepEqual(readSettings(memory({'haru-settings-v1': '{"theme":"neon"}'})), {theme: 'light', notifications: false});
});

test('settings are saved and validated', () => {
  const storage = memory();
  assert.deepEqual(saveSettings({theme: 'dark'}, storage), {theme: 'dark', notifications: false});
  assert.deepEqual(saveSettings({notifications: true}, storage), {theme: 'dark', notifications: true});
  assert.throws(() => saveSettings({theme: 'neon'}, storage));
  assert.deepEqual(readSettings(storage), {theme: 'dark', notifications: true});
});
