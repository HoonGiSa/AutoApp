// 설정 첫 화면 목록의 오른쪽에 보이는 '지금 값' 문구입니다 (들어가지 않아도 상태를 알 수 있게).
// 화면(DOM) 없이 동작해서 테스트에서 바로 불러 씁니다.

export const THEME_NAMES = {light: '라이트', dark: '다크', system: '기기 설정'};
export const TONE_NAMES = {base: '기본', dawn: '새벽', morning: '아침', day: '낮', evening: '저녁', night: '밤'};

// 화면: 테마 · 분위기(자동 또는 고정한 톤). 분위기를 켜고 효과를 끈 경우만 '효과 꺼짐'을 덧붙입니다.
export function displaySummary(settings) {
  if (!settings.mood) return `${THEME_NAMES[settings.theme]} · ${TONE_NAMES[settings.tone]} 톤`;
  return `${THEME_NAMES[settings.theme]} · 분위기 자동${settings.effects ? '' : ' · 효과 꺼짐'}`;
}

// 알림: 브라우저 권한(granted·denied·default·unsupported)과 사용자의 켜기를 함께 봅니다.
export function notificationsSummary(settings, permission) {
  if (permission === 'unsupported') return '지원 안 됨';
  if (permission === 'denied') return '차단됨';
  return settings.notifications && permission === 'granted' ? '켜짐' : '꺼짐';
}
