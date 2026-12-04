import test from 'node:test';
import assert from 'node:assert/strict';
import {readSettings, saveSettings, SEASON_DEFAULTS} from '../public/settings.js';

function memory(initial = {}) {
  const data = {...initial};
  return {data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }};
}

const DEFAULT = {theme: 'light', mood: true, tone: 'base', effects: true, seasonsDefault: true, seasons: SEASON_DEFAULTS, notifications: false};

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
  saveSettings({seasonsDefault: false}, storage);
  const next = saveSettings({seasons: {blossom: {from: '03-30', to: '04-20'}}}, storage);
  assert.deepEqual(next.seasons, {blossom: {from: '03-30', to: '04-20'}, leaves: SEASON_DEFAULTS.leaves});
  assert.throws(() => saveSettings({seasons: {leaves: {from: '10-32', to: '11-15'}}}, storage));
  assert.throws(() => saveSettings({seasons: {spring: {from: '03-01', to: '03-10'}}}, storage));
  assert.deepEqual(readSettings(storage).seasons.blossom, {from: '03-30', to: '04-20'});
});

test('the settings list shows each section\'s current value', async () => {
  const {displaySummary, notificationsSummary} = await import('../public/settings/summary.js');
  assert.equal(displaySummary(DEFAULT), '라이트 · 분위기 자동');
  assert.equal(displaySummary({...DEFAULT, theme: 'system', mood: false, tone: 'evening'}), '기기 설정 · 저녁 톤');
  assert.equal(displaySummary({...DEFAULT, effects: false}), '라이트 · 분위기 자동 · 효과 꺼짐');
  assert.equal(displaySummary({...DEFAULT, mood: false, effects: false}), '라이트 · 기본 톤', '분위기를 끄면 효과는 따로 안 적음');
  assert.equal(notificationsSummary({...DEFAULT, notifications: true}, 'granted'), '켜짐');
  assert.equal(notificationsSummary({...DEFAULT, notifications: true}, 'default'), '꺼짐', '권한 없으면 켜도 꺼짐');
  assert.equal(notificationsSummary(DEFAULT, 'denied'), '차단됨');
  assert.equal(notificationsSummary(DEFAULT, 'unsupported'), '지원 안 됨');
});

test('every settings section is its own screen linked from the list, with a back link', async () => {
  const {readFile} = await import('node:fs/promises');
  const read = path => readFile(new URL(`../public/settings/${path}`, import.meta.url), 'utf8');
  const list = await read('index.html');
  const sections = [...list.matchAll(/<a class="row row-link" href="\/settings\/([a-z-]+)\/">/g)].map(m => m[1]);
  assert.deepEqual(sections, ['account', 'display', 'notifications', 'about']);
  for (const section of sections) {
    const html = await read(`${section}/index.html`);
    assert.ok(html.includes('<a class="back-link" href="/settings/">설정</a>'), `${section}: 뒤로 링크`);
    assert.ok(html.includes('id="tabbar"'), `${section}: 하단 탭`);
    for (const [, src] of html.matchAll(/<script type="module" src="([^"]+)"/g)) {
      await readFile(new URL(`../public${src}`, import.meta.url)); // 불러오는 스크립트가 실제로 있어야 함
    }
  }
});

test('the season default checkbox resets the ranges and locks them until unchecked', () => {
  const storage = memory();
  assert.equal(readSettings(storage).seasonsDefault, true, '처음엔 기본값 사용');
  assert.deepEqual(saveSettings({seasons: {blossom: {from: '03-30', to: '04-20'}}}, storage).seasons, SEASON_DEFAULTS, '체크된 동안은 날짜를 바꿔도 기본값');
  saveSettings({seasonsDefault: false}, storage);
  saveSettings({seasons: {blossom: {from: '03-30', to: '04-20'}}}, storage);
  assert.deepEqual(readSettings(storage).seasons.blossom, {from: '03-30', to: '04-20'});
  const reset = saveSettings({seasonsDefault: true}, storage);
  assert.deepEqual(reset.seasons, SEASON_DEFAULTS, '다시 체크하면 기본 기간으로');
  assert.deepEqual(JSON.parse(storage.data['haru-settings-v1']).seasons, SEASON_DEFAULTS, 'theme.js가 읽는 저장값도 기본값');
  assert.throws(() => saveSettings({seasonsDefault: 'yes'}, storage));
  // 체크 기능이 생기기 전에 저장된 설정: 바꾼 기간이 있으면 체크 해제 상태로 이어짐
  const old = memory({'haru-settings-v1': JSON.stringify({seasons: {blossom: {from: '03-30', to: '04-20'}, leaves: SEASON_DEFAULTS.leaves}})});
  assert.equal(readSettings(old).seasonsDefault, false);
  assert.equal(readSettings(old).seasons.blossom.from, '03-30');
});

test('logged-in devices get a readable name and relative time', async () => {
  const {deviceName, agoText} = await import('../public/settings/account/devices.js');
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'), '아이폰 · Safari');
  assert.equal(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'), '아이폰 · 홈 화면 앱');
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0'), '윈도우 PC · Edge');
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'), '윈도우 PC · Chrome');
  assert.equal(deviceName(''), '알 수 없는 기기');
  const now = Date.UTC(2026, 11, 4, 12);
  assert.equal(agoText(now - 20000, now), '방금');
  assert.equal(agoText(now - 5 * 60000, now), '5분 전');
  assert.equal(agoText(now - 3 * 3600000, now), '3시간 전');
  assert.equal(agoText(now - 2 * 86400000, now), '2일 전');
});
