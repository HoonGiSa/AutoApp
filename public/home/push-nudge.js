// 홈 맨 위 '이 기기는 알림이 꺼져 있어요 · 켜기' 띠.
// 앱을 다시 설치하면 알림 권한이 처음으로 돌아가는데(아이폰·안드로이드 모두), 권한은 사용자가 누를 때만 물을 수 있어
// 자동으로 켜 둘 수 없음 → 알림을 쓰는 계정이면 눈에 띄게 알려 한 번 눌러 켜게 함 (2026-12-10, 재설치 뒤 길 안내 알림을 못 받음).
// 판단(shouldNudge)은 import 없이 둬서 테스트가 그대로 불러 씀.

export const NUDGE_OFF_KEY = 'haru-push-nudge-off'; // 이 기기에서 '닫기'를 누름 (기기에만 둠)
export const LOCATION_KEY = 'haru-location-v1';

// state: /push.js pushState() 값, devices: 이 계정에서 알림을 켠 기기 수(다시 설치하기 전 구독 포함),
// location: 계정의 위치 설정({guide, notify}), dismissed: 이 기기에서 닫았는지
export function shouldNudge({state, devices = 0, location = null, dismissed = false}) {
  if (state !== 'off' || dismissed) return false;
  return devices > 0 || location?.guide === true || location?.notify === true;
}

const read = (storage, key) => {
  try { return JSON.parse(storage.getItem(key) || 'null'); } catch { return null; }
};

// box: <section id="push-nudge" hidden> (index.html). 조용히 실패(로그인 전·오프라인).
export async function mountPushNudge(box, {toast = () => {}, storage = localStorage} = {}) {
  if (!box) return;
  const [{pushState, enablePush}, {getJson}] = await Promise.all([import('/push.js'), import('/api.js')]);
  const state = await pushState().catch(() => 'unsupported');
  if (state !== 'off' || storage.getItem(NUDGE_OFF_KEY)) return;
  const devices = await getJson('/api/push/key').then(info => Number(info?.devices) || 0).catch(() => 0);
  if (!shouldNudge({state, devices, location: read(storage, LOCATION_KEY)})) return;

  box.querySelector('[data-nudge="on"]').addEventListener('click', async event => {
    event.currentTarget.disabled = true;
    try {
      await enablePush(); // 권한 요청은 이 누름 안에서
      box.hidden = true;
      toast('이 기기 알림을 켰어요');
    } catch (error) {
      event.currentTarget.disabled = false;
      toast(error.message);
    }
  });
  box.querySelector('[data-nudge="close"]').addEventListener('click', () => {
    storage.setItem(NUDGE_OFF_KEY, '1');
    box.hidden = true;
  });
  box.hidden = false;
}
