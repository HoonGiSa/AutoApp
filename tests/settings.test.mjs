import test from 'node:test';
import assert from 'node:assert/strict';
import {readSettings, saveSettings, SEASON_DEFAULTS} from '../public/settings.js';

function memory(initial = {}) {
  const data = {...initial};
  return {data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }};
}

const DEFAULT = {theme: 'light', mood: true, tone: 'base', effects: true, seasons: SEASON_DEFAULTS, notifications: false};

test('settings default to light theme, mood and effects on, notifications off', () => {
  assert.deepEqual(readSettings(memory()), DEFAULT);
  assert.deepEqual(readSettings(memory({'haru-settings-v1': 'not json'})), DEFAULT);
  assert.deepEqual(readSettings(memory({'haru-settings-v1': '{"theme":"neon","tone":"neon","seasons":{"blossom":{"from":"13-01","to":"04-01"}}}'})), DEFAULT);
});

test('settings are saved and validated', () => {
  const storage = memory();
  assert.deepEqual(saveSettings({theme: 'dark'}, storage), {...DEFAULT, theme: 'dark'});
  assert.equal(saveSettings({notifications: true}, storage).notifications, true);
  assert.throws(() => saveSettings({theme: 'neon'}, storage));
  assert.throws(() => saveSettings({mood: 'yes'}, storage));
  assert.equal(saveSettings({mood: false}, storage).mood, false);
  assert.equal(saveSettings({tone: 'evening'}, storage).tone, 'evening');
  assert.throws(() => saveSettings({tone: 'neon'}, storage));
  assert.equal(saveSettings({effects: false}, storage).effects, false);
  assert.throws(() => saveSettings({effects: 1}, storage));
  saveSettings({mood: true, tone: 'base', effects: true}, storage);
  assert.deepEqual(readSettings(storage), {...DEFAULT, theme: 'dark', notifications: true});
});

test('season ranges can be changed one at a time and must be month-day', () => {
  const storage = memory();
  const next = saveSettings({seasons: {blossom: {from: '03-30', to: '04-20'}}}, storage);
  assert.deepEqual(next.seasons, {blossom: {from: '03-30', to: '04-20'}, leaves: SEASON_DEFAULTS.leaves});
  assert.throws(() => saveSettings({seasons: {leaves: {from: '10-32', to: '11-15'}}}, storage));
  assert.throws(() => saveSettings({seasons: {spring: {from: '03-01', to: '03-10'}}}, storage));
  assert.deepEqual(readSettings(storage).seasons.blossom, {from: '03-30', to: '04-20'});
});
