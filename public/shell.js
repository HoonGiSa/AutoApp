// 모든 화면이 같이 쓰는 앱 틀: 하단 탭 바, 로고, 공통 아이콘, 기능 색, 토스트, 기능별 CSS 불러오기, 날씨·계절 효과.
import '/effects.js';
import {startSync} from '/sync.js';
import {refreshPush} from '/push.js';
// 한 기능에서만 쓰는 아이콘·코드는 여기 두지 않고 그 기능 폴더(public/<id>/)에 둡니다.

export const svg = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

// 여러 화면이 같이 쓰는 아이콘
export const ICONS = {
  home: svg('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/>'),
  refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  swap: svg('<path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/>'),
  star: svg('<path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1L3.2 9.4l6.1-.8z"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  // 하루 얼굴: 시계 말풍선 + 반짝이 (앱 아이콘 public/icons/haru-icon.svg와 같은 그림, 원본은 docs/images/haru-brand.webp)
  haru: svg('<path d="M15.1 4.7A7.8 7.8 0 0 0 5.6 16.8L3.2 20L9.3 19.1A7.8 7.8 0 0 0 19.1 10.5"/><path stroke-width="1.5" d="M11.4 6.9V10.8L14.2 8.5"/><path stroke-width="1.1" d="M6.1 11.6L7 11.6M16.7 11.6L15.8 11.6M11.4 16.9L11.4 16M11.4 6.3L11.4 7.2"/><path stroke-width="1.3" d="M9.1 13.3Q11.4 15.5 13.7 13.3"/><path d="M19.6 1.7Q20.3 3.9 22.5 4.6Q20.3 5.3 19.6 7.5Q18.9 5.3 16.7 4.6Q18.9 3.9 19.6 1.7Z" fill="currentColor" stroke="none"/>'),
  chat: svg('<path d="M12 4c-4.7 0-8.5 3-8.5 6.8 0 2.4 1.5 4.5 3.8 5.7l-.8 3.2 3.7-2.2c.6.1 1.2.1 1.8.1 4.7 0 8.5-3 8.5-6.8S16.7 4 12 4z"/>'),
  admin: svg('<path d="M12 3 4 6v6c0 5 3.4 8.3 8 9 4.6-.7 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>'),
  grip: svg('<path d="M4 8h16M4 12h16M4 16h16"/>'),
  module: svg('<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>'),
};

// 기능 아이콘: 기능 모듈 정의의 icon(SVG 안쪽 그림)으로 만듭니다. 없으면 기본 아이콘.
export const moduleIcon = module => (module?.icon ? svg(module.icon) : ICONS.module);

// 파스텔 색 6가지 (style.css의 .hue-* 와 같은 이름)
export const HUES = ['peach', 'mint', 'sky', 'lavender', 'butter', 'rose'];
// 기능 색: 기능 모듈 정의의 hue를 씁니다. 없으면 기능 이름으로 골라 늘 같은 색이 나옵니다.
export function hueFor(module) {
  if (HUES.includes(module?.hue)) return 'hue-' + module.hue;
  const sum = [...String(module?.id || '')].reduce((total, ch) => total + ch.charCodeAt(0), 0);
  return 'hue-' + HUES[sum % HUES.length];
}
// 목록의 n번째 항목에 돌아가며 색을 줍니다 (자주 가는 길, 계정 등).
export const hueAt = index => 'hue-' + HUES[index % HUES.length];

// 기능의 CSS를 한 번만 불러옵니다 (예: 홈에서 대중교통 위젯을 그릴 때 /transit/transit.css).
export function loadStyle(href) {
  if (!href.startsWith('/') || document.querySelector(`link[rel="stylesheet"][href="${href}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

let modulesPromise;
// 기능 목록은 한 화면에서 한 번만 받아옵니다.
export function loadModules() {
  modulesPromise ||= fetch('/api/modules').then(async response => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data.modules;
  });
  return modulesPromise;
}

// 탭 사이 이동은 '뒤로 가기' 기록을 쌓지 않습니다 (앱의 탭처럼).
// 그래서 Safari의 가장자리 뒤로·앞으로 가기로 탭을 오가거나, 첫 탭에서 더 뒤로 넘어가는 일이 없습니다.
// (기능 화면 → 대중교통처럼 안으로 들어가는 이동은 기록을 남겨 뒤로 가기로 돌아올 수 있습니다.)
export function goTab(href) {
  location.replace(href);
}

function tab(href, label, icon, active) {
  const link = document.createElement('a');
  link.className = 'tab';
  link.href = href;
  link.innerHTML = icon; // 이 파일에 직접 적은 SVG만 넣습니다.
  link.append(label);
  if (active) link.setAttribute('aria-current', 'page');
  link.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button > 0) return; // 새 탭으로 열기 등은 그대로
    event.preventDefault();
    if (!active || location.pathname !== href) goTab(href); // 탭 안쪽 화면(설정 › 화면 등)에서 누르면 그 탭 첫 화면으로
  });
  return link;
}

// ── 하위 화면 ─────────────────────────
// 설정 › 화면처럼 목록에서 들어간 화면은 제목 위에 '‹ 설정' 링크(a.back-link)를 둡니다.
// 목록에서 들어왔으면 뒤로 가기(기록이 쌓이지 않게), 주소로 바로 열었으면 목록 화면으로 바꿔 엽니다.
// 화면을 오른쪽으로 밀어도 같은 동작입니다 (탭 넘기기 대신).
const backHref = () => document.querySelector('a.back-link')?.getAttribute('href') || '';
function cameFrom(href) {
  try {
    const from = new URL(document.referrer);
    return from.origin === location.origin && from.pathname === href;
  } catch {
    return false;
  }
}
export function goBack() {
  const href = backHref();
  if (!href) return;
  if (cameFrom(href) && history.length > 1) history.back();
  else location.replace(href);
}
document.addEventListener('click', event => {
  const link = event.target.closest?.('a.back-link');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.button > 0) return;
  event.preventDefault();
  goBack();
});
// 기능 화면(대중교통·날씨·캘린더 등, 기능 탭 안쪽)에는 '‹ 기능' 링크를 자동으로 붙입니다. 화면 HTML에 따로 적지 않아도 됩니다.
// 제목 머리(.page-head)가 있으면 제목 위에, 없으면(캘린더) 화면 맨 위에.
function renderModuleBack() {
  const page = document.querySelector('main.page');
  // 하단 탭이 없는 화면(로그인·환영)은 어느 탭에도 안 맞아 '기능'으로 셈되므로 제외
  // 하루·관리자 탭은 계정 정보를 받기 전엔 탭 목록에 없을 수 있어(앱을 켜고 바로 그 화면이 열릴 때) 주소로 직접 가림
  const path = location.pathname;
  const ownTab = isHomePath(path) || ['/apps', '/hunbis', '/settings', '/admin'].some(prefix => path.startsWith(prefix));
  if (!page || !document.getElementById('tabbar') || backHref() || ownTab) return;
  const link = document.createElement('a');
  link.className = 'back-link';
  link.href = '/apps/';
  link.textContent = '기능';
  const head = page.querySelector('.page-head');
  if (head) head.prepend(link);
  else page.insertBefore(link, page.querySelector(':scope > :not(.brand-mark)'));
}
function markPushed() {
  const page = document.querySelector('main.page');
  if (page && backHref() && cameFrom(backHref())) page.classList.add('pushed');
}

// 로그인한 내 계정: {enabled: true, account: {id, name, email, role, features}} 또는 로그인이 꺼져 있으면 {enabled: false, missing}.
// 한 화면에서 한 번만 받아옵니다.
let mePromise;
export function loadMe() {
  mePromise ||= fetch('/api/auth/me').then(response => response.json()).catch(() => ({}));
  return mePromise;
}

// 탭: '홈 · 기능 · 하루 · 설정 · 관리자'. 각 기능은 '기능' 화면에서 고릅니다.
//  - 하루(AI 비서와 대화, public/hunbis/)는 하루 권한이 있는 계정(관리자는 항상)에게만 보입니다.
//  - 관리자는 관리자 계정에게만 보입니다.
//  (로그인이 꺼져 있으면 둘 다 로컬 개발 화면에서만.) 실제 권한 검사는 항상 서버가 합니다.
// 탭이 늦게 나타나 깜빡이지 않도록 지난번 결과를 이 탭(sessionStorage)에 기억해 먼저 그립니다.
const TABS_KEY = 'haru-extra-tabs';
const isLocal = () => ['127.0.0.1', 'localhost'].includes(location.hostname);
let extraTabs = (() => {
  try { return {hunbis: false, admin: false, ...JSON.parse(sessionStorage.getItem(TABS_KEY))}; } catch { return {hunbis: false, admin: false}; }
})();

const isHomePath = path => path === '/' || path === '/index.html';
function visibleTabs() {
  return [
    {href: '/', label: '홈', icon: ICONS.home, here: isHomePath},
    {href: '/apps/', label: '기능', icon: ICONS.module, here: null}, // 기능 안의 화면(대중교통·날씨 등)도 이 탭
    ...(extraTabs.hunbis ? [{href: '/hunbis/', label: '하루', icon: ICONS.haru, here: path => path.startsWith('/hunbis')}] : []),
    {href: '/settings/', label: '설정', icon: ICONS.settings, here: path => path.startsWith('/settings')},
    ...(extraTabs.admin ? [{href: '/admin/', label: '관리자', icon: ICONS.admin, here: path => path.startsWith('/admin')}] : []),
  ];
}
// 지금 화면이 몇 번째 탭인지 (어느 탭에도 안 맞으면 '기능')
function currentTab() {
  const tabs = visibleTabs();
  const found = tabs.findIndex(t => t.here?.(location.pathname));
  return found >= 0 ? found : tabs.findIndex(t => t.href === '/apps/');
}

function renderTabbar() {
  const bar = document.getElementById('tabbar');
  if (!bar) return;
  const draw = () => {
    const now = currentTab();
    bar.replaceChildren(...visibleTabs().map((t, index) => tab(t.href, t.label, t.icon, index === now)));
  };
  draw();
  loadMe().then(me => {
    const local = me.enabled === false && isLocal();
    const admin = me.account?.role === 'admin' || local;
    const hunbis = admin || Boolean(me.account?.features?.includes('hunbis'));
    const next = {hunbis, admin};
    sessionStorage.setItem(TABS_KEY, JSON.stringify(next));
    if (next.hunbis !== extraTabs.hunbis || next.admin !== extraTabs.admin) {
      extraTabs = next;
      draw();
    }
  });
}

// 모든 화면 오른쪽 위에 붓글씨 'Haru' 로고를 같은 자리에 둡니다. 누르면 홈으로 갑니다.
function renderBrand() {
  const page = document.querySelector('main.page');
  if (!page || page.querySelector('.brand-mark')) return;
  const brand = document.createElement('a');
  brand.className = 'brand-mark';
  brand.href = '/';
  brand.innerHTML = `<svg class="brand-glyph" viewBox="0 0 24 24" fill="none" stroke="url(#brand-grad)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><defs><linearGradient id="brand-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--brand-1)"/><stop offset="1" stop-color="var(--brand-2)"/></linearGradient></defs><path d="M15.1 4.7A7.8 7.8 0 0 0 5.6 16.8L3.2 20L9.3 19.1A7.8 7.8 0 0 0 19.1 10.5"/><path stroke-width="1.5" d="M11.4 6.9V10.8L14.2 8.5"/><path stroke-width="1.1" d="M6.1 11.6L7 11.6M16.7 11.6L15.8 11.6M11.4 16.9L11.4 16M11.4 6.3L11.4 7.2"/><path stroke-width="1.3" d="M9.1 13.3Q11.4 15.5 13.7 13.3"/><path d="M19.6 1.7Q20.3 3.9 22.5 4.6Q20.3 5.3 19.6 7.5Q18.9 5.3 16.7 4.6Q18.9 3.9 19.6 1.7Z" fill="url(#brand-grad)" stroke="none"/></svg><span>하루</span>`;
  brand.setAttribute('aria-label', '하루 홈');
  page.prepend(brand);
}

// 아이폰 홈 화면 앱: 화면 맨 위에 색이 칠해진 고정 요소가 없으면 상태 표시줄 경계가 뿌옇게 번집니다.
// 바탕색으로 칠한 고정 띠(.top-edge, style.css)를 항상 둡니다 (상태 표시줄과 같은 색이라 눈에 띄지 않음).
function renderTopEdge() {
  if (document.querySelector('.top-edge')) return;
  const edge = document.createElement('div');
  edge.className = 'top-edge';
  edge.setAttribute('aria-hidden', 'true');
  document.body.append(edge);
}

// 화면 아래에 잠깐 보였다가 사라지는 안내 문구입니다.
let toastTimer;
// 시트·옆 패널(모달 dialog)이 열려 있으면 그것들이 화면 맨 위 층이라 토스트가 뒤에 가려짐 → 그때는 토스트도 맨 위 층으로 올림(popover).
// 열린 것이 없으면 평소 자리로 되돌림. popover를 모르는 브라우저는 예전 그대로
function raiseToast(element) {
  try {
    if (!element.showPopover) return;
    const open = element.hasAttribute('popover') && element.matches(':popover-open');
    if (document.querySelector('dialog:modal')) {
      element.popover = 'manual';
      if (open) element.hidePopover(); // 다시 띄워야 나중에 열린 시트보다 위로 감
      element.showPopover();
    } else if (element.hasAttribute('popover')) {
      if (open) element.hidePopover();
      element.removeAttribute('popover');
    }
  } catch { /* 못 올리면 평소 자리 그대로 */ }
}

export function toast(text, ms = 3500) {
  const element = document.getElementById('toast');
  if (!element) return;
  clearTimeout(toastTimer);
  element.textContent = text;
  raiseToast(element);
  element.classList.remove('hide');
  if (text) toastTimer = setTimeout(() => element.classList.add('hide'), ms);
}

// ── 시트 닫기 제스처 ─────────────────────────
// 아래에서 올라오는 시트(dialog.sheet)를 아이폰처럼 닫습니다.
//  - 위쪽(손잡이·제목 부분)을 잡고 아래로 끌어내리면 닫힘 (조금만 끌면 제자리로)
//  - 시트 바깥(어두운 배경)을 누르면 닫힘
const SHEET_DRAG_ZONE = 76; // 시트 위쪽에서 끌기를 시작할 수 있는 높이(px)

function closeSheet(sheet) {
  sheet.style.transition = 'transform .2s ease-in';
  sheet.style.transform = 'translateY(100%)';
  setTimeout(() => {
    sheet.close();
    sheet.style.transition = '';
    sheet.style.transform = '';
  }, 200);
}

document.addEventListener('pointerdown', event => {
  const sheet = event.target.closest?.('dialog.sheet[open]');
  if (!sheet || event.button > 0 || sheet.scrollTop > 2) return;
  if (event.clientY - sheet.getBoundingClientRect().top > SHEET_DRAG_ZONE) return;
  if (event.target.closest('button, input, select, textarea, a, label')) return; // 뒤로·닫기 버튼 등은 그대로 눌림

  const startY = event.clientY;
  const startTime = performance.now();
  let distance = 0;
  sheet.setPointerCapture(event.pointerId);
  sheet.style.transition = 'none';

  const move = e => {
    distance = Math.max(0, e.clientY - startY); // 위로는 끌리지 않습니다.
    sheet.style.transform = `translateY(${distance}px)`;
  };
  const end = () => {
    sheet.removeEventListener('pointermove', move);
    sheet.removeEventListener('pointerup', end);
    sheet.removeEventListener('pointercancel', end);
    const speed = distance / Math.max(1, performance.now() - startTime); // px/ms
    const far = distance > Math.min(140, sheet.offsetHeight * 0.25);
    if (far || (speed > 0.6 && distance > 30)) {
      closeSheet(sheet);
    } else {
      sheet.style.transition = 'transform .2s ease-out';
      sheet.style.transform = '';
    }
  };
  sheet.addEventListener('pointermove', move);
  sheet.addEventListener('pointerup', end);
  sheet.addEventListener('pointercancel', end);
});

document.addEventListener('click', event => {
  const sheet = event.target;
  if (!(sheet instanceof HTMLDialogElement) || !sheet.classList.contains('sheet') || !sheet.open) return;
  const box = sheet.getBoundingClientRect();
  const outside = event.clientY < box.top || event.clientY > box.bottom || event.clientX < box.left || event.clientX > box.right;
  if (outside) closeSheet(sheet);
});

// ── 왼쪽 패널 (공통 부품 .side-panel) ─────────
// dialog를 왼쪽에서 밀려 나오게 열고 닫습니다. 바깥(어두운 곳) 누르기·Esc·왼쪽으로 밀기로 닫힘.
export function sidePanel(dialog) {
  function open() {
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => dialog.classList.add('open'));
  }
  function close() {
    if (!dialog.open) return;
    dialog.classList.remove('open');
    setTimeout(() => { if (!dialog.classList.contains('open')) dialog.close(); }, 220);
  }
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  let start = null;
  dialog.addEventListener('touchstart', event => {
    const touch = event.touches[0];
    start = event.touches.length === 1 ? {x: touch.clientX, y: touch.clientY} : null;
  }, {passive: true});
  dialog.addEventListener('touchend', event => {
    if (!start) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    start = null;
    if (dx < -60 && Math.abs(dy) < Math.abs(dx) * 0.6) close();
  }, {passive: true});
  return {open, close};
}

// ── 탭 넘기기 제스처 ─────────────────────────
// 화면을 왼쪽·오른쪽으로 밀면 옆 탭으로 갑니다: 홈 ↔ 기능 (↔ 하루) ↔ 설정 (↔ 관리자).
// 기능 안의 화면(대중교통·날씨 등)은 '기능' 탭 자리로 봅니다.
// 화면 어디서 시작해도(가장자리 근처 포함) 됩니다. 맨 왼쪽 탭(홈)에서는 오른쪽으로, 맨 오른쪽 탭에서는 왼쪽으로
// 더 넘어가지 않고 살짝 튕기기만 합니다. (Safari가 가장자리 밀기를 가져가면 touchcancel이 와서 아무 일도 하지 않습니다.)
const SWIPE_MIN_PX = 60;
const tabOrder = () => visibleTabs().map(t => t.href);

// 손가락 아래에 옆으로 넘길 수 있는 영역이 있는지 (새로 만드는 가로 스크롤도 자동으로 포함)
function inSideScroller(node) {
  for (let el = node; el && el !== document.body; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue;
    const overflow = getComputedStyle(el).overflowX;
    if ((overflow === 'auto' || overflow === 'scroll') && el.scrollWidth > el.clientWidth + 1) return true;
  }
  return false;
}

let swipe = null;
document.addEventListener('touchstart', event => {
  swipe = null;
  if (event.touches.length !== 1 || document.querySelector('dialog[open]')) return;
  const touch = event.touches[0];
  // 옆으로 스크롤되는 곳(자주 가는 길·지역 칩·시간별 그래프 등)·입력칸·위젯 편집 중·자체로 좌우 밀기를 쓰는 곳(.swipe-own, 캘린더 달 넘기기)에는 탭을 넘기지 않습니다.
  if (event.target.closest('.tone-picker, .segmented, input, textarea, select, .widget.editing, .drag-handle, .swipe-own') || inSideScroller(event.target)) return;
  swipe = {x: touch.clientX, y: touch.clientY, time: performance.now()};
}, {passive: true});

document.addEventListener('touchend', event => {
  if (!swipe) return;
  const touch = event.changedTouches[0];
  const dx = touch.clientX - swipe.x;
  const dy = touch.clientY - swipe.y;
  const quick = performance.now() - swipe.time < 700;
  swipe = null;
  if (!quick || Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dy) > Math.abs(dx) * 0.5) return;
  if (backHref()) return dx > 0 ? goBack() : bounce('left'); // 하위 화면: 오른쪽으로 밀면 뒤로
  const order = tabOrder();
  const next = currentTab() + (dx < 0 ? 1 : -1); // 왼쪽으로 밀면 다음 탭, 오른쪽으로 밀면 이전 탭
  if (next >= 0 && next < order.length) goTab(order[next]);
  else bounce(dx < 0 ? 'left' : 'right'); // 끝 탭: 더 넘어가지 않고 튕김
}, {passive: true});
document.addEventListener('touchcancel', () => { swipe = null; }, {passive: true});

// 화면 안에서 좌우로 넘기기(캘린더 달 넘기기 등): update()가 바꾼 내용을 옆으로 넘어가게 그림. 페이지 이동과 같은 모션(style.css '화면 넘김').
// direction 'forward'(다음: 새 내용이 오른쪽에서)·'back'. 넘어갈 곳에 class="slide-area". 지원하지 않는 브라우저·방향이 없으면 그냥 바꿈.
export function slideSwap(direction, update) {
  const root = document.documentElement;
  if (!direction || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve(update());
  root.dataset.slide = direction;
  const transition = document.startViewTransition(() => update());
  const done = () => { delete root.dataset.slide; };
  transition.finished.then(done, done);
  return transition.updateCallbackDone;
}

// 화면 안에서 위아래로 줄이기·펼치기(캘린더 달력 손잡이): update()가 바꾼 크기·자리를 화면 넘김과 같은 속도로 부드럽게 옮김.
// 크기가 바뀌는 곳에 class="slide-area", 그 아래에서 따라 움직일 곳에 class="slide-follow".
export const morphSwap = update => slideSwap('morph', update);

// 끝 탭에서 더 밀었을 때 화면이 살짝 밀렸다 돌아오는 표시
function bounce(direction) {
  const page = document.querySelector('main.page');
  if (!page) return;
  page.classList.remove('edge-left', 'edge-right');
  void page.offsetWidth; // 같은 방향으로 연달아 밀어도 다시 튕기게
  page.classList.add(`edge-${direction}`);
  setTimeout(() => page.classList.remove(`edge-${direction}`), 350);
}

renderBrand();
renderTopEdge();
renderTabbar();
renderModuleBack();
markPushed();

// 계정별 서버 저장: 로그인했으면 서버 값을 받아 이 기기와 맞추고, 바꾼 값을 서버로 보냅니다 (/sync.js).
loadMe().then(startSync);
// 백그라운드 알림: 서비스 워커를 등록하고, 이 기기가 알림을 켜 두었으면 지금 계정에 구독을 다시 알려 둠 (/push.js)
loadMe().then(me => { if (me.account) refreshPush(); });
