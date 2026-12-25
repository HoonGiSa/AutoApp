import {ApiError} from './errors.mjs';
import {createSettingsStore} from './settings-store.mjs';

// 계정별 저장 API: 화면이 기기(localStorage)에 두던 값을 계정마다 서버에도 저장해, 아이폰·노트북에서 같은 화면을 봅니다.
// 화면 쪽 짝은 public/sync.js입니다. 저장할 수 있는 이름은 아래 목록뿐이고 (public/sync.js의 SYNCED_KEYS와 같아야 함,
// tests/user-data.test.mjs가 검사), 값의 세부 형식은 각 화면의 저장 코드가 검사합니다. 서버는 크기와 JSON 여부만 봅니다.

export const USER_DATA_KEYS = [
  'haru-settings-v1', // 테마·분위기·효과·계절 기간·알림 (public/settings.js)
  'haru-home-widgets-v1', // 홈 위젯 배치 (public/home/layout.js)
  'commute-pilot-trips-v2', // 대중교통 저장한 길 (public/transit/storage.js)
  'haru-weather-places-v1', // 날씨 지역 목록 (public/weather/my-places.js)
  'haru-apps-order-v1', // 기능 탭 기능 순서 (public/apps/order.js)
  'haru-hunbis-prefs-v1', // 하루 대화방 설정: 글자 크기·답 소리 크기 (public/hunbis/prefs.js)
  'haru-location-v1', // 위치: 구역을 드나들 때 알림 받기 (public/settings/location/location.js, core/location.mjs)
  'haru-mini-order-v1', // 왼쪽 패널의 미니앱 순서 (public/hunbis/mini/order.js)
];
export const USER_DATA_MAX = 60 * 1024; // 값 하나 최대 크기 (글자 수). 화면이 keepalive로 보낼 수 있는 64KB 안쪽

function cleanValue(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > USER_DATA_MAX) throw new ApiError(400, '저장할 값이 너무 크거나 올바르지 않아요.');
  let parsed;
  try { parsed = JSON.parse(value); } catch { throw new ApiError(400, '저장할 값이 올바르지 않아요.'); }
  if (parsed === null || typeof parsed !== 'object') throw new ApiError(400, '저장할 값이 올바르지 않아요.');
  return value;
}

export function userDataRoutes(db) {
  const store = createSettingsStore(db);
  return [
    {method: 'GET', path: '/api/account/data', access: 'user', handle: ({account}) => ({values: store.list(account.id)})},
    // value가 null이면 지웁니다.
    {method: 'POST', path: '/api/account/data', access: 'user', handle: ({account, body}) => {
      const key = body?.key;
      if (!USER_DATA_KEYS.includes(key)) throw new ApiError(400, '저장할 수 없는 항목이에요.');
      const value = cleanValue(body.value);
      if (value === null) store.remove(account.id, key);
      else store.set(account.id, key, value);
      return {ok: true};
    }},
  ];
}
