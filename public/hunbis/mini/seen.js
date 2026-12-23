// 미니앱을 어디까지 봤는지 (이 기기에만 — 설정이 아니라 '마지막으로 본 자리', 로그아웃하면 지움: sync.js DEVICE_KEYS).
// 하루가 말로 내용을 넣었거나 앱을 고쳤는데 아직 안 열어 봤으면 왼쪽 패널의 그 줄에 점을 보임.
const KEY = 'haru-mini-seen-v1';
export const ASK_NEW = '미니앱 만들어 줘: '; // '새 미니앱 만들기'를 누르면 입력칸에 채우는 말

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
export const isNews = (app, seen = read()) => (seen[app.id] || 0) < app.rev;
export function markSeen(id, rev) {
  try { localStorage.setItem(KEY, JSON.stringify({...read(), [id]: rev})); } catch { /* 못 적으면 점이 남을 뿐 */ }
}
