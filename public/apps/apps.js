// 기능 선택 화면: 서버에 등록된 기능 모듈을 카드로 보여줍니다.
// 모듈을 추가·삭제하면 이 화면은 고치지 않아도 자동으로 반영됩니다.
// 순서는 사람마다: 카드를 길게 누르거나 '편집'을 누르면 흔들리고, 다른 카드 위로 끌어 놓으면 둘이 자리를 바꿉니다 (order.js, 계정별 저장).
import {loadModules, moduleIcon, hueFor} from '/shell.js';
import {syncedStorage} from '/sync.js';
import {readOrder, sortModules, swapped, writeOrder} from '/apps/order.js';

const status = document.getElementById('status');
const list = document.getElementById('modules');
const editButton = document.getElementById('edit-apps');
const hint = document.getElementById('apps-hint');

let modules = [];
let editing = false;

function card(module) {
  const item = document.createElement('a');
  item.className = 'card module-card ' + hueFor(module);
  item.href = module.page;
  item.dataset.id = module.id;
  const icon = document.createElement('span');
  icon.className = 'module-icon';
  icon.innerHTML = moduleIcon(module); // 모듈 정의의 아이콘 (우리 서버가 준 SVG)
  const title = document.createElement('strong');
  title.textContent = module.name;
  const description = document.createElement('p');
  description.textContent = module.description;
  item.append(icon, title, description);
  return item;
}

function render() {
  list.replaceChildren(...sortModules(modules, readOrder(syncedStorage)).map(card));
  list.classList.toggle('editing', editing);
  list.classList.toggle('swipe-own', editing); // 편집 중 옆으로 끌어도 탭이 넘어가지 않게
  editButton.textContent = editing ? '완료' : '편집';
  hint.textContent = editing ? '카드를 다른 카드 위로 끌어 놓으면 자리를 바꿔요' : '길게 누르면 순서를 바꿀 수 있어요';
  document.getElementById('apps-tools').hidden = modules.length < 2;
}

function setEditing(on) {
  editing = on;
  render();
}

// ── 끌어서 자리 바꾸기: 끄는 카드와 손가락 아래 자리의 카드 둘만 바꿈 (다른 카드는 그대로) ──
// 늘 처음 순서에서 두 칸을 바꾼 모양으로 보여주므로, 처음 자리로 돌아오면 원래대로.
function startDrag(event, item) {
  item.classList.add('dragging');
  try { item.setPointerCapture(event.pointerId); } catch {} // 손가락이 카드 밖으로 나가도 계속 받기
  const cards = new Map([...list.children].map(c => [c.dataset.id, c]));
  const start = [...cards.keys()];
  const from = start.indexOf(item.dataset.id);
  const onMove = e => {
    const target = document.elementsFromPoint(e.clientX, e.clientY).find(el => el !== item && el.classList?.contains('module-card'));
    if (!target) return;
    const slot = [...list.children].indexOf(target);
    const next = swapped(start, from, slot);
    if (next.join() !== [...list.children].map(c => c.dataset.id).join()) list.append(...next.map(id => cards.get(id)));
  };
  const onEnd = () => {
    item.removeEventListener('pointermove', onMove);
    item.removeEventListener('pointerup', onEnd);
    item.removeEventListener('pointercancel', onEnd);
    item.classList.remove('dragging');
    writeOrder(syncedStorage, [...list.children].map(c => c.dataset.id));
  };
  item.addEventListener('pointermove', onMove);
  item.addEventListener('pointerup', onEnd);
  item.addEventListener('pointercancel', onEnd);
}

// 길게 누르면 편집 모드 (아이폰 홈 화면처럼). 편집 중엔 누르자마자 끌기.
const LONG_PRESS_MS = 550;
let pressTimer = null;
let pressStart = null;
let suppressClick = false;

function cancelPress() {
  clearTimeout(pressTimer);
  pressStart = null;
}

list.addEventListener('pointerdown', event => {
  const item = event.target.closest('.module-card');
  if (!item || event.button !== 0) return;
  if (editing) {
    event.preventDefault();
    startDrag(event, item);
    return;
  }
  suppressClick = false; // 지난번 길게 누르기에서 클릭이 안 생겼어도 이번 누름은 정상으로
  pressStart = {x: event.clientX, y: event.clientY};
  pressTimer = setTimeout(() => {
    suppressClick = true;
    navigator.vibrate?.(10);
    setEditing(true);
  }, LONG_PRESS_MS);
});
list.addEventListener('pointermove', event => {
  if (pressStart && Math.hypot(event.clientX - pressStart.x, event.clientY - pressStart.y) > 8) cancelPress();
});
for (const type of ['pointerup', 'pointercancel', 'pointerleave']) list.addEventListener(type, cancelPress);
// 편집 중이거나 길게 눌러 편집에 들어간 직후엔 기능으로 들어가지 않음
list.addEventListener('click', event => {
  if (!editing && !suppressClick) return;
  suppressClick = false;
  event.preventDefault();
}, true);
list.addEventListener('contextmenu', event => {
  if (pressStart || editing) event.preventDefault();
});

editButton.onclick = () => setEditing(!editing);

try {
  modules = await loadModules();
  render();
  status.hidden = true;
} catch {
  status.textContent = '서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요.';
}
