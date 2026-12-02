// 모든 화면이 같이 쓰는 앱 틀: 하단 탭 바, 로고, 공통 아이콘, 기능 색, 토스트, 기능별 CSS 불러오기, 날씨·계절 효과.
import '/effects.js';
// 한 기능에서만 쓰는 아이콘·코드는 여기 두지 않고 그 기능 폴더(public/<id>/)에 둡니다.

export const svg = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

// 여러 화면이 같이 쓰는 아이콘
export const ICONS = {
  home: svg('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/>'),
  refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  swap: svg('<path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/>'),
  star: svg('<path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1L3.2 9.4l6.1-.8z"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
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
