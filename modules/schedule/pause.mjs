import {createSettingsStore} from '../../core/settings-store.mjs';

// 예약 전부 멈춤 (2026-12-15): 알림·브리핑을 하나하나 끄지 않고 한 번에 멈추는 계정별 스위치.
// 멈춘 동안에는 때가 와도 아무것도 보내지 않고 다음 때로 넘김(한 번짜리는 울리지 않고 지나감). 다시 켜면 그 뒤의 때부터 울림.
// 계정별 저장(user_settings)에 두지만 화면이 직접 쓰는 값이 아니라 예약 API·하루 도구로만 바꿈(USER_DATA_KEYS에 없음).
export const PAUSE_KEY = 'haru-schedule-pause-v1';

export function createPause({db, now = () => Date.now()}) {
  const settings = createSettingsStore(db);
  const paused = userId => {
    try {
      return JSON.parse(settings.list(userId)[PAUSE_KEY] || 'null')?.paused === true;
    } catch {
      return false;
    }
  };
  return {
    paused,
    set(userId, on) {
      if (on === true) settings.set(userId, PAUSE_KEY, JSON.stringify({paused: true, at: now()}), now());
      else settings.remove(userId, PAUSE_KEY);
      return {paused: on === true};
    },
  };
}
