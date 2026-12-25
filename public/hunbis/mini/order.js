// 왼쪽 패널의 미니앱 순서: 기본은 만든(같이 쓰는 앱은 수락한) 차례대로 고정, 사용자가 '순서 바꾸기'로 옮기면 그대로 (사용자 결정 2026-12-25).
// 옮긴 순서는 앱 id 배열로 저장 — 이 기기와 계정별 서버 (/sync.js). 순서에 없는 새 앱은 맨 아래에.
import {syncedStorage} from '../../sync.js'; // 상대 경로: 테스트(Node)에서도 불러오도록

export const ORDER_KEY = 'haru-mini-order-v1';
const ID = /^[\w-]{1,40}$/;
const LIMIT = 200;
const ENDS = ['pointerup', 'pointercancel', 'lostpointercapture'];

export function readOrder(storage = syncedStorage) {
  try {
    const list = JSON.parse(storage.getItem(ORDER_KEY));
    return Array.isArray(list) ? list.filter(id => typeof id === 'string' && ID.test(id)).slice(0, LIMIT) : [];
  } catch { return []; }
}
export function writeOrder(ids, storage = syncedStorage) { storage.setItem(ORDER_KEY, JSON.stringify([...new Set(ids)].filter(id => ID.test(id)).slice(0, LIMIT))); }

export function sortApps(apps, order = []) {
  const rank = new Map(order.map((id, i) => [id, i]));
  const place = app => rank.get(app.id) ?? Infinity;
  const since = app => app.addedAt ?? app.createdAt ?? 0;
  return [...apps].sort((a, b) => (place(a) === place(b) ? since(a) - since(b) : place(a) - place(b)));
}

// 손잡이(.conv-grip)를 끌어 줄을 위아래로 옮김. 손잡이에 초점을 두고 ↑·↓ 키로도 됨. onMove(옮긴 뒤의 줄들)
export function makeSortable(rows, onMove) {
  const list = () => [...rows[0].parentElement.children].filter(row => rows.includes(row));
  const moved = () => onMove(list());
  for (const row of rows) {
    const grip = row.querySelector('.conv-grip');
    grip.addEventListener('touchstart', event => event.stopPropagation(), {passive: true}); // 옆으로 밀어 패널 닫기와 섞이지 않게
    grip.addEventListener('keydown', event => {
      const step = {ArrowUp: -1, ArrowDown: 1}[event.key];
      const all = list();
      const other = step && all[all.indexOf(row) + step];
      if (!step) return;
      event.preventDefault();
      if (!other) return;
      if (step < 0) row.after(other); else row.before(other);
      moved();
    });
    grip.addEventListener('pointerdown', event => {
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      let from = event.clientY;
      let changed = false;
      row.classList.add('dragging');
      const move = ({clientY}) => {
        // 옆 줄의 가운데를 지나면 자리를 바꾸고, 그만큼 끌기 시작한 자리도 옮김
        for (;;) {
          const all = list();
          const dy = clientY - from;
          const other = all[all.indexOf(row) + Math.sign(dy)];
          const size = other?.offsetHeight || 0;
          if (!other || Math.abs(dy) <= size / 2) break; // 딱 반 칸이면 안 바꿈 (바꾸면 반대쪽으로 다시 반 칸이 되어 끝없이 되풀이)
          if (dy < 0) row.after(other); else row.before(other); // 끄는 줄은 그대로 두고 옆 줄이 비켜 감 (줄을 뺐다 넣으면 폰이 끌기를 끊음)
          from += Math.sign(dy) * size;
          changed = true;
        }
        row.style.transform = `translateY(${clientY - from}px)`;
      };
      const end = () => {
        grip.removeEventListener('pointermove', move);
        for (const name of ENDS) grip.removeEventListener(name, end);
        row.classList.remove('dragging');
        row.style.transform = '';
        if (changed) moved();
      };
      grip.addEventListener('pointermove', move);
      for (const name of ENDS) grip.addEventListener(name, end);
    });
  }
}
