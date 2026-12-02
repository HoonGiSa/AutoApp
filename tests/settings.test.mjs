import test from 'node:test';
import assert from 'node:assert/strict';
import {readSettings, saveSettings} from '../public/settings.js';

function memory(initial = {}) {
  const data = {...initial};
  return {data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }};
}

test('settings default to light theme, mood on, notifications off', () => {
  assert.deepEqual(readSettings(memory()), {theme: 'light', mood: true, notifications: false});
  assert.deepEqual(readSettings(memory({'haru-settings-v1': 'not json'})), {theme: 'light', mood: true, notifications: false});
  assert.deepEqual(readSettings(memory({'haru-settings-v1': '{"theme":"neon"}'})), {theme: 'light', mood: true, notifications: false});
});

test('settings are saved and validated', () => {
  const storage = memory();
  assert.deepEqual(saveSettings({theme: 'dark'}, storage), {theme: 'dark', mood: true, notifications: false});
  assert.deepEqual(saveSettings({notifications: true}, storage), {theme: 'dark', mood: true, notifications: true});
  assert.throws(() => saveSettings({theme: 'neon'}, storage));
  assert.throws(() => saveSettings({mood: 'yes'}, storage));
  assert.equal(saveSettings({mood: false}, storage).mood, false);
  saveSettings({mood: true}, storage);
  assert.deepEqual(readSettings(storage), {theme: 'dark', mood: true, notifications: true});
});
