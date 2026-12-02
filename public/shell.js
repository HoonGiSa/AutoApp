// 모든 화면이 같이 쓰는 앱 틀: 하단 탭 바와 기능 아이콘.
// 탭 목록은 서버의 /api/modules에서 받으므로, 모듈을 추가하면 탭도 자동으로 생깁니다.

const svg = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

export const ICONS = {
  home: svg('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/>'),
  transit: svg('<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14"/><circle cx="9" cy="14" r=".6" fill="currentColor"/><circle cx="15" cy="14" r=".6" fill="currentColor"/><path d="m8 21 2-4M16 21l-2-4"/>'),
  bus: svg('<rect x="4" y="3" width="16" height="15" rx="3"/><path d="M4 11h16M8 21v-3M16 21v-3"/>'),
  walk: svg('<circle cx="13" cy="4" r="2"/><path d="m9 21 3-7 3 3v4M7 12l3-4 4 1 2 3"/>'),
  flag: svg('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
  refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  swap: svg('<path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/>'),
  star: svg('<path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1L3.2 9.4l6.1-.8z"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  admin: svg('<path d="M12 3 4 6v6c0 5 3.4 8.3 8 9 4.6-.7 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>'),
  grip: svg('<path d="M4 8h16M4 12h16M4 16h16"/>'),
  module: svg('<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>'),
};

export const iconFor = id => ICONS[id] || ICONS.module;

// 파스텔 색 6가지 (style.css의 .hue-* 와 같은 이름)
export const HUES = ['peach', 'mint', 'sky', 'lavender', 'butter', 'rose'];
// 기능마다 고정 색을 줍니다. 목록에 없는 새 기능은 이름으로 색을 골라 늘 같은 색이 나옵니다.
const MODULE_HUES = {transit: 'sky', weather: 'butter', budget: 'mint', invest: 'lavender', home: 'peach', news: 'rose'};
export function hueFor(id = '') {
  if (MODULE_HUES[id]) return 'hue-' + MODULE_HUES[id];
  const sum = [...id].reduce((total, ch) => total + ch.charCodeAt(0), 0);
  return 'hue-' + HUES[sum % HUES.length];
}
// 목록의 n번째 항목에 돌아가며 색을 줍니다 (자주 가는 길, 계정 등).
export const hueAt = index => 'hue-' + HUES[index % HUES.length];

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

function tab(href, label, icon, active) {
  const link = document.createElement('a');
  link.className = 'tab';
  link.href = href;
  link.innerHTML = icon; // 이 파일에 직접 적은 SVG만 넣습니다.
  link.append(label);
  if (active) link.setAttribute('aria-current', 'page');
  return link;
}

// 관리자 탭을 보여줄지: 지금은 로그인이 없으므로 로컬 개발 화면(127.0.0.1, localhost)에서만 보여줍니다.
// 로그인이 생기면 서버가 알려주는 계정 역할(role === 'admin')로 바꿉니다. 실제 권한 검사는 항상 서버가 합니다.
export function isAdminPreview() {
  return ['127.0.0.1', 'localhost'].includes(location.hostname);
}

// 탭은 '홈 · 기능 · 설정'과, 관리자에게만 보이는 '관리자'입니다. 각 기능은 '기능' 화면에서 고릅니다.
function renderTabbar() {
  const bar = document.getElementById('tabbar');
  if (!bar) return;
  const path = location.pathname;
  const isHome = path === '/' || path === '/index.html';
  const isSettings = path.startsWith('/settings');
  const isAdmin = path.startsWith('/admin');
  bar.replaceChildren(
    tab('/', '홈', ICONS.home, isHome),
    tab('/apps/', '기능', ICONS.module, !isHome && !isSettings && !isAdmin),
    tab('/settings/', '설정', ICONS.settings, isSettings),
  );
  if (isAdminPreview()) bar.append(tab('/admin/', '관리자', ICONS.admin, isAdmin));
}

// 모든 화면 오른쪽 위에 붓글씨 'Haru' 로고를 같은 자리에 둡니다. 누르면 홈으로 갑니다.
function renderBrand() {
  const page = document.querySelector('main.page');
  if (!page || page.querySelector('.brand-mark')) return;
  const brand = document.createElement('a');
  brand.className = 'brand-mark';
  brand.href = '/';
  brand.lang = 'en';
  brand.textContent = 'Haru';
  brand.setAttribute('aria-label', '하루 홈');
  page.prepend(brand);
}

// 화면 아래에 잠깐 보였다가 사라지는 안내 문구입니다.
let toastTimer;
export function toast(text, ms = 3500) {
  const element = document.getElementById('toast');
  if (!element) return;
  clearTimeout(toastTimer);
  element.textContent = text;
  element.classList.remove('hide');
  if (text) toastTimer = setTimeout(() => element.classList.add('hide'), ms);
}

renderBrand();
renderTabbar();
