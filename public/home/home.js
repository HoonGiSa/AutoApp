// 홈 화면: 사용자가 고른 위젯을 원하는 순서로 보여줍니다.
// 위젯 목록은 각 모듈이 서버에 등록하고(/api/modules의 widgets),
// 그리는 코드는 각 모듈의 /<모듈 id>/widgets.js에 있습니다.
import {loadModules, ICONS, moduleIcon, hueFor, toast} from '/shell.js';
import {createLayoutRepository} from '/home/layout.js';
import {syncedStorage} from '/sync.js';
import {mountPushNudge} from '/home/push-nudge.js';

const $ = id => document.getElementById(id);
const layout = createLayoutRepository(syncedStorage);
const SAFE_ID = /^[a-z][a-z0-9-]{0,39}$/;

let editing = false;
let cleanups = [];
const renderers = new Map(); // 모듈 id → widgets.js에서 받은 위젯 목록

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function greet() {
  const now = new Date();
  const hour = now.getHours();
  $('greeting').textContent = hour < 5 ? '늦은 밤이에요'
    : hour < 11 ? '좋은 아침이에요'
    : hour < 17 ? '좋은 오후예요'
    : '좋은 저녁이에요';
  $('today').textContent = now.toLocaleDateString('ko-KR', {month: 'long', day: 'numeric', weekday: 'long'});
}

// 모듈의 위젯 코드를 필요할 때만 불러옵니다.
async function widgetsOf(moduleId) {
  if (!SAFE_ID.test(moduleId)) return {};
  if (!renderers.has(moduleId)) {
    renderers.set(moduleId, import(`/${moduleId}/widgets.js`).then(m => m.widgets || {}).catch(() => ({})));
  }
  return renderers.get(moduleId);
}

// ── 위젯 그리기 ─────────────────────────────

function frameFor(widget, module, meta) {
  const card = el('section', 'card widget ' + hueFor(module));
  const head = el('header', 'widget-head');
  const icon = el('span', 'widget-icon');
  icon.innerHTML = moduleIcon(module); // 모듈 정의의 아이콘 (우리 서버가 준 SVG)
  const title = el('a', 'widget-title', `${module.name} · ${meta.name}`);
  const refresh = el('button', 'icon-button small');
  refresh.type = 'button';
  refresh.hidden = true;
  refresh.setAttribute('aria-label', '새로고침');
  refresh.innerHTML = ICONS.refresh;
  head.append(icon, title, refresh);
  const body = el('div', 'widget-body');
  card.append(head, body);

  if (editing) decorateForEdit(card, widget, head);

  const frame = {
    body,
    setTitle: text => { title.textContent = `${module.name} · ${text}`; },
    setLink: href => { if (href.startsWith('/')) title.href = href; },
    onRefresh: fn => {
      refresh.hidden = false;
      refresh.onclick = fn;
    },
  };
  return {card, frame};
}

// ── 편집 모드: 삭제 버튼(−)과 끌어서 순서 바꾸기(≡) ─────────────────────────────

function decorateForEdit(card, widget, head) {
  card.classList.add('editing');
  card.dataset.id = widget.id;

  const remove = el('button', 'remove-badge', '−');
  remove.type = 'button';
  remove.setAttribute('aria-label', '위젯 삭제');
  remove.onclick = async () => {
    await layout.remove(widget.id);
    toast('위젯을 지웠어요.');
    render();
  };

  const handle = el('button', 'drag-handle');
  handle.type = 'button';
  handle.innerHTML = ICONS.grip;
  handle.setAttribute('aria-label', '끌어서 순서 바꾸기 (키보드: 위·아래 화살표)');
  handle.addEventListener('pointerdown', event => startDrag(event, card));
  handle.addEventListener('keydown', event => {
    const offset = {ArrowUp: -1, ArrowDown: 1}[event.key];
    if (!offset) return;
    event.preventDefault();
    layout.move(widget.id, offset).then(render);
  });

  card.prepend(remove);
  head.append(handle);
}

let dragging = false;

function startDrag(event, card) {
  event.preventDefault();
  if (dragging) return;
  dragging = true;
  const list = $('widgets');
  card.classList.add('dragging');

  // 손가락이 다른 위젯의 가운데를 지나면 그 자리로 옮깁니다.
  const onMove = e => {
    const y = e.clientY;
    if (y < 80) scrollBy(0, -12);
    else if (y > innerHeight - 120) scrollBy(0, 12);
    for (const other of [...list.children]) {
      if (other === card) continue;
      const box = other.getBoundingClientRect();
      const middle = box.top + box.height / 2;
      const otherIsAbove = other.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING;
      if (otherIsAbove && y < middle) {
        list.insertBefore(card, other);
        break;
      }
      if (!otherIsAbove && y > middle) list.insertBefore(card, other.nextSibling);
    }
  };

  // 손가락이 손잡이 밖으로 나가도 따라가도록 창 전체에서 움직임을 받습니다.
  const onEnd = async () => {
    removeEventListener('pointermove', onMove);
    removeEventListener('pointerup', onEnd);
    removeEventListener('pointercancel', onEnd);
    dragging = false;
    card.classList.remove('dragging');
    const ids = [...list.children].map(c => c.dataset.id).filter(Boolean);
    try {
      await layout.reorder(ids);
    } catch (error) {
      toast(error.message);
    }
    render();
  };

  addEventListener('pointermove', onMove);
  addEventListener('pointerup', onEnd);
  addEventListener('pointercancel', onEnd);
}

// 위젯을 길게 누르면 편집 모드로 들어갑니다 (아이폰 홈 화면처럼).
const LONG_PRESS_MS = 550;
let pressTimer = null;
let pressStart = null;
let suppressClick = false;

$('widgets').addEventListener('pointerdown', event => {
  if (editing || event.button !== 0 || !event.target.closest('.widget')) return;
  pressStart = {x: event.clientX, y: event.clientY};
  pressTimer = setTimeout(() => {
    suppressClick = true;
    editing = true;
    navigator.vibrate?.(10);
    toast('≡ 를 끌어서 순서를 바꾸고, − 로 지워요.');
    render();
  }, LONG_PRESS_MS);
});
$('widgets').addEventListener('pointermove', event => {
  if (pressStart && Math.hypot(event.clientX - pressStart.x, event.clientY - pressStart.y) > 8) cancelPress();
});
function cancelPress() {
  clearTimeout(pressTimer);
  pressStart = null;
}
for (const type of ['pointerup', 'pointercancel', 'pointerleave']) $('widgets').addEventListener(type, cancelPress);
// 길게 눌러 편집에 들어간 직후의 클릭(링크 이동 등)은 무시합니다.
$('widgets').addEventListener('click', event => {
  if (!suppressClick) return;
  suppressClick = false;
  event.preventDefault();
  event.stopPropagation();
}, true);
$('widgets').addEventListener('contextmenu', event => {
  if (pressStart || editing) event.preventDefault();
});

let renderVersion = 0;

async function render() {
  // 이전에 그린 위젯의 타이머 등을 멈춥니다. 늦게 끝난 이전 그리기는 버립니다.
  const version = ++renderVersion;
  for (const cleanup of cleanups) cleanup?.();
  cleanups = [];

  let items;
  let modules = [];
  try {
    [items, modules] = await Promise.all([layout.list(), loadModules().catch(() => [])]);
  } catch (error) {
    toast(error.message, 6000);
    items = [];
  }
  if (!items.length) editing = false;
  $('edit-home').hidden = !items.length;
  $('edit-home').textContent = editing ? '완료' : '편집';
  $('home-empty').hidden = items.length > 0;
  if (version !== renderVersion) return;

  const cards = [];
  for (const widget of items) {
    const module = modules.find(m => m.id === widget.module);
    const meta = module?.widgets?.find(w => w.type === widget.type);
    if (!module || !meta) {
      // 기능이 꺼졌거나 사라진 위젯은 편집할 때만 보여줍니다.
      if (editing) {
        const card = el('section', 'card widget');
        const head = el('header', 'widget-head');
        head.append(el('p', 'widget-empty widget-title', '더 이상 쓸 수 없는 위젯이에요.'));
        card.append(head);
        decorateForEdit(card, widget, head);
        cards.push(card);
      }
      continue;
    }
    const {card, frame} = frameFor(widget, module, meta);
    cards.push(card);
    widgetsOf(module.id).then(list => {
      if (version !== renderVersion) return;
      const renderer = list[widget.type];
      if (!renderer) {
        frame.body.replaceChildren(el('p', 'widget-empty', '위젯을 불러오지 못했어요.'));
        return;
      }
      try {
        cleanups.push(renderer.render(frame, widget.settings));
      } catch {
        frame.body.replaceChildren(el('p', 'widget-empty', '위젯을 그리지 못했어요.'));
      }
    });
  }
  $('widgets').replaceChildren(...cards);
}

$('edit-home').onclick = () => {
  editing = !editing;
  if (editing) toast('≡ 를 끌어서 순서를 바꾸고, − 로 지워요.');
  render();
};

// ── 위젯 추가 시트 ─────────────────────────────

function sheetItem(title, detail, onClick, module) {
  const item = el('button', 'sheet-item' + (module ? ' ' + hueFor(module) : ''));
  item.type = 'button';
  if (module) {
    const icon = el('span', 'widget-icon');
    icon.innerHTML = moduleIcon(module);
    item.append(icon);
  }
  const text = el('span', 'sheet-item-text');
  text.append(el('strong', '', title), el('small', '', detail));
  item.append(text);
  item.onclick = onClick;
  return item;
}

function showSheet(heading, children, back) {
  $('sheet-heading').textContent = heading;
  $('sheet-back').hidden = !back;
  $('sheet-back').onclick = back;
  $('sheet-body').replaceChildren(...children);
  // 단계가 바뀌면 초점을 제목으로 옮깁니다 (화면 읽기 프로그램도 새 단계를 읽어 줍니다).
  if ($('widget-sheet').open) $('sheet-heading').focus();
}

async function addWidget(module, meta, settings) {
  try {
    await layout.add({module: module.id, type: meta.type, settings});
    $('widget-sheet').close();
    toast(`${meta.name} 위젯을 올렸어요.`);
    render();
  } catch (error) {
    toast(error.message);
  }
}

// 위젯 추가는 3단계입니다: ① 기능 고르기 → ② 그 기능의 위젯 고르기 → ③ (필요하면) 설정 고르기

// ③ 설정 고르기 (예: 어느 저장한 길을 보여줄지)
async function chooseSettings(module, meta) {
  const renderer = (await widgetsOf(module.id))[meta.type];
  if (!renderer?.options) return addWidget(module, meta, {});
  try {
    const {choices, empty} = await renderer.options();
    showSheet(meta.name, choices.length
      ? choices.map(c => sheetItem(c.label, c.detail, () => addWidget(module, meta, c.settings)))
      : [el('p', 'widget-empty', empty || '고를 수 있는 항목이 없어요.')],
    () => chooseWidget(module));
  } catch (error) {
    toast(error.message);
  }
}

// ② 기능 안의 위젯 고르기
function chooseWidget(module) {
  showSheet(module.name, module.widgets.map(meta =>
    sheetItem(meta.name, meta.description, () => chooseSettings(module, meta))), chooseModule);
}

// ① 기능 고르기 (위젯이 있는 기능만)
async function chooseModule() {
  let modules = [];
  try {
    modules = (await loadModules()).filter(m => m.widgets?.length);
  } catch {
    return toast('서버에 연결하지 못했습니다.');
  }
  showSheet('위젯 추가', modules.length
    ? modules.map(m => sheetItem(m.name, `위젯 ${m.widgets.length}개`, () => chooseWidget(m), m))
    : [el('p', 'widget-empty', '아직 위젯을 제공하는 기능이 없어요.')]);
  if (!$('widget-sheet').open) $('widget-sheet').showModal();
}

$('add-widget').onclick = chooseModule;
$('sheet-close').onclick = () => $('widget-sheet').close();

// 다른 탭에서 홈 설정이나 저장한 길이 바뀌면 다시 그립니다.
window.addEventListener('storage', () => render());

greet();
render();
// 알림을 쓰는 계정인데 이 기기 알림이 꺼져 있으면 맨 위에 켜기 띠 (앱을 다시 설치한 뒤)
mountPushNudge(document.querySelector('#push-nudge'), {toast}).catch(() => {});
