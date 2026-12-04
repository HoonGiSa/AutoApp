// 앱 설정(테마·분위기·날씨 효과·알림)을 보관합니다. 기기(localStorage)에 두고, 로그인했으면 계정별 서버에도 저장합니다 (/sync.js).
// 테마·분위기·효과 적용은 /theme.js가 맡습니다.
import {syncedStorage} from './sync.js'; // 상대 경로: 테스트(Node)에서도 불러오도록

const KEY = 'haru-settings-v1';
export const THEMES = ['light', 'dark', 'system'];
// 분위기를 끈 경우 고정할 바탕 톤 (style.css의 [data-time] 이름과 같음)
export const TONES = ['base', 'dawn', 'morning', 'day', 'evening', 'night'];

// 계절 효과 기본 기간 (월-일, 수도권 평년 기준). 그해 개화·단풍 시기에 맞춰 설정에서 바꿀 수 있습니다.
export const SEASON_DEFAULTS = {
  blossom: {from: '03-25', to: '04-15'}, // 벚꽃
  leaves: {from: '10-25', to: '11-15'}, // 단풍
};

// mood: 시간대·날씨에 따라 바탕 빛 색을 바꿀지, tone: 끈 경우 고정할 톤
// effects: 비·눈·햇살·바람·벚꽃·단풍 효과를 보여줄지 (분위기를 켠 경우에만 동작)
// seasonsDefault: 계절 효과 기간을 기본값으로 쓸지. 켜면 seasons는 늘 SEASON_DEFAULTS로 저장됩니다.
const DEFAULTS = {theme: 'light', mood: true, tone: 'base', effects: true, seasonsDefault: true, seasons: SEASON_DEFAULTS, notifications: false};

const MONTH_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const validRange = range => range && MONTH_DAY.test(range.from) && MONTH_DAY.test(range.to);

const sameAsDefaults = seasons => Object.entries(SEASON_DEFAULTS).every(([name, range]) =>
  seasons[name].from === range.from && seasons[name].to === range.to);

function readSeasons(saved) {
  return Object.fromEntries(Object.entries(SEASON_DEFAULTS).map(([name, range]) =>
    [name, validRange(saved?.[name]) ? {from: saved[name].from, to: saved[name].to} : {...range}]));
}

export function readSettings(storage = syncedStorage) {
  try {
    const saved = JSON.parse(storage.getItem(KEY) || '{}');
    const seasons = readSeasons(saved.seasons);
    // 기본값 체크가 생기기 전에 저장된 설정: 기간이 기본값과 같으면 체크된 것으로 봅니다.
    const seasonsDefault = typeof saved.seasonsDefault === 'boolean' ? saved.seasonsDefault : sameAsDefaults(seasons);
    return {
      theme: THEMES.includes(saved.theme) ? saved.theme : DEFAULTS.theme,
      mood: saved.mood !== false,
      tone: TONES.includes(saved.tone) ? saved.tone : DEFAULTS.tone,
      effects: saved.effects !== false,
      seasonsDefault,
      seasons: seasonsDefault ? readSeasons() : seasons,
      notifications: saved.notifications === true,
    };
  } catch {
    return {...DEFAULTS, seasons: readSeasons()};
  }
}

export function saveSettings(changes, storage = syncedStorage) {
  const current = readSettings(storage);
  const next = {...current, ...changes, seasons: {...current.seasons, ...changes.seasons}};
  if (next.seasonsDefault === true) next.seasons = readSeasons(); // 기본값을 쓰는 동안은 기간을 바꿀 수 없음
  const valid = THEMES.includes(next.theme)
    && typeof next.mood === 'boolean'
    && TONES.includes(next.tone)
    && typeof next.effects === 'boolean'
    && typeof next.seasonsDefault === 'boolean'
    && Object.keys(SEASON_DEFAULTS).every(name => validRange(next.seasons[name]))
    && Object.keys(next.seasons).length === Object.keys(SEASON_DEFAULTS).length
    && typeof next.notifications === 'boolean';
  if (!valid) throw new Error('설정 값이 올바르지 않습니다.');
  storage.setItem(KEY, JSON.stringify(next));
  return next;
}
