import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// theme.js는 브라우저에서 바로 실행되는 일반 스크립트라서, 가짜 window/document 위에서 실행해 decide()를 꺼냅니다.
function loadTheme() {
  const attributes = {};
  const root = {
    dataset: {},
    setAttribute: (name, value) => { attributes[name] = value; },
    removeAttribute: name => { delete attributes[name]; },
  };
  const window = {
    matchMedia: () => ({matches: false, addEventListener() {}}),
    addEventListener() {},
  };
  const context = {
    window,
    document: {documentElement: root, querySelector: () => null, addEventListener() {}},
    localStorage: {getItem: () => null, setItem() {}},
    setInterval: () => 0,
    Date,
  };
  vm.runInNewContext(readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8'), context);
  return window.HaruTheme;
}

const {decide} = loadTheme();
const SEASONS = {blossom: {from: '03-25', to: '04-15'}, leaves: {from: '10-25', to: '11-15'}};
const ON = {mood: true, tone: 'base', effects: true, seasons: SEASONS};
const at = text => new Date(text); // 이 컴퓨터 시각 기준 (getHours/getMonth를 씀)

test('weather effects follow the condition and time of day', () => {
  assert.equal(decide(ON, {mood: 'rain', condition: 'rain', wind: 2}, at('2026-12-02T14:00')).fx, 'rain');
  assert.equal(decide(ON, {mood: 'rain', condition: 'sleet', wind: 2}, at('2026-12-02T14:00')).fx, 'rain');
  assert.equal(decide(ON, {mood: 'snow', condition: 'snow', wind: 2}, at('2026-12-02T14:00')).fx, 'snow');
  assert.equal(decide(ON, {mood: 'clear', condition: 'clear', wind: 2}, at('2026-12-02T09:00')).fx, 'sun');
  assert.equal(decide(ON, {mood: 'clear', condition: 'clear', wind: 2}, at('2026-12-02T21:00')).fx, null); // 밤에는 햇살 없음
  assert.equal(decide(ON, {mood: 'clear', condition: 'partly', wind: 2}, at('2026-12-02T14:00')).fx, null); // 구름많음은 쨍쨍하지 않음
  assert.equal(decide(ON, null, at('2026-12-02T14:00')).fx, null); // 최근 날씨 없음
});

test('strong wind adds the windy mark', () => {
  assert.equal(decide(ON, {mood: 'cloudy', condition: 'cloudy', wind: 7.2}, at('2026-12-02T14:00')).windy, '1');
  assert.equal(decide(ON, {mood: 'cloudy', condition: 'cloudy', wind: 5}, at('2026-12-02T14:00')).windy, null);
});

test('season effects use date ranges and give way to rain and snow', () => {
  const sunny = {mood: 'clear', condition: 'clear', wind: 1};
  assert.equal(decide(ON, sunny, at('2026-04-05T14:00')).season, 'blossom');
  assert.equal(decide(ON, sunny, at('2026-04-05T14:00')).fx, 'sun'); // 햇살 + 벚꽃 함께
  assert.equal(decide(ON, null, at('2026-11-01T14:00')).season, 'leaves'); // 날씨를 몰라도 계절 효과는 나옴
  assert.equal(decide(ON, sunny, at('2026-05-01T14:00')).season, null);
  const rainy = decide(ON, {mood: 'rain', condition: 'rain', wind: 1}, at('2026-04-05T14:00'));
  assert.deepEqual([rainy.fx, rainy.season], ['rain', null]);
  const custom = {...ON, seasons: {...SEASONS, blossom: {from: '04-10', to: '04-25'}}};
  assert.equal(decide(custom, sunny, at('2026-04-05T14:00')).season, null);
  const winter = {...ON, seasons: {...SEASONS, leaves: {from: '12-20', to: '01-05'}}}; // 연말을 넘는 기간
  assert.equal(decide(winter, null, at('2026-01-02T14:00')).season, 'leaves');
});

test('effects need mood and the effects switch', () => {
  const rain = {mood: 'rain', condition: 'rain', wind: 9};
  const noEffects = decide({...ON, effects: false}, rain, at('2026-04-05T14:00'));
  assert.deepEqual([noEffects.weather, noEffects.fx, noEffects.season, noEffects.windy], ['rain', null, null, null]);
  const noMood = decide({...ON, mood: false, tone: 'evening'}, rain, at('2026-04-05T14:00'));
  assert.deepEqual({...noMood}, {time: 'evening', weather: null, fx: null, season: null, windy: null});
});
