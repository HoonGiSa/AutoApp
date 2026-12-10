// 하루 대화방 설정 가운데 계정에 저장하는 값: 글자 크기·답 소리 크기.
// 설정은 기기가 아니라 계정을 따라감(사용자 결정 2026-12-10) → 값 하나(PREFS_KEY, 객체)로 묶어 계정별 저장(/sync.js)에 태움.
// 그 계정으로 로그인한 모든 기기와 '하루 음성' 앱이 같은 값을 씀. 소리 크기는 voice-volume.js가 같은 이름에서 직접 읽음(그 파일은 다른 파일을 안 불러옴).
// 실시간 대화(liveMode·liveVoice)는 2026-12-10에 걷어냄 — 저장된 값에 남아 있어도 아무도 안 읽음.
import {syncedStorage} from '../sync.js'; // 상대 경로: 테스트(Node)에서도 불러오도록

export const PREFS_KEY = 'haru-hunbis-prefs-v1';
// 예전에 이 기기에만 저장하던 이름들 → 처음 한 번 계정 값으로 옮기고 지움
const OLD_KEYS = {font: 'haru-hunbis-font-v1', volume: 'haru-voice-volume-v1'};
const GONE_KEYS = ['haru-live-mode-v1', 'haru-live-voice-v1']; // 걷어낸 실시간 대화 설정: 옮기지 않고 지우기만

export function readPrefs(storage = syncedStorage) {
  try {
    const value = JSON.parse(storage?.getItem(PREFS_KEY) || 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

// 하나만 바꿔 저장 (기기에 쓰고 서버로 보냄). 저장 못 해도 지금 화면엔 적용된 채로 둠
export function savePref(name, value, storage = syncedStorage) {
  try { storage.setItem(PREFS_KEY, JSON.stringify({...readPrefs(storage), [name]: value})); } catch { /* 다음에 다시 기본 */ }
}

// 예전 값 옮기기: 계정 값에 아직 없는 항목만 채우고, 예전 이름은 지움(다른 계정으로 로그인했을 때 넘어가지 않게)
export function migrateOldPrefs(storage = syncedStorage) {
  try {
    const prefs = readPrefs(storage);
    const found = {};
    for (const key of GONE_KEYS) storage.removeItem(key);
    for (const [name, key] of Object.entries(OLD_KEYS)) {
      const raw = storage.getItem(key);
      if (raw === null || raw === undefined) continue;
      storage.removeItem(key);
      if (name in prefs) continue;
      if (Number.isInteger(Number(raw))) found[name] = Number(raw);
    }
    if (Object.keys(found).length) storage.setItem(PREFS_KEY, JSON.stringify({...prefs, ...found}));
  } catch { /* 못 옮기면 기본값으로 */ }
}
