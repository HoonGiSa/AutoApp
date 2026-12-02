// 앱 설정(테마·분위기·알림)을 보관합니다. 지금은 기기별 localStorage에 저장합니다.
// 로그인이 생기면 계정별 서버 저장으로 바꿉니다. 테마 적용은 /theme.js가 맡습니다.

const KEY = 'haru-settings-v1';
export const THEMES = ['light', 'dark', 'system'];
// mood: 시간대·날씨에 따라 바탕 빛 색을 바꿀지 (기본 켬)
const DEFAULTS = {theme: 'light', mood: true, notifications: false};

export function readSettings(storage = localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(KEY) || '{}');
    return {
      theme: THEMES.includes(saved.theme) ? saved.theme : DEFAULTS.theme,
      mood: saved.mood !== false,
      notifications: saved.notifications === true,
    };
  } catch {
    return {...DEFAULTS};
  }
}

export function saveSettings(changes, storage = localStorage) {
  const next = {...readSettings(storage), ...changes};
  if (!THEMES.includes(next.theme) || typeof next.mood !== 'boolean' || typeof next.notifications !== 'boolean') throw new Error('설정 값이 올바르지 않습니다.');
  storage.setItem(KEY, JSON.stringify(next));
  return next;
}
