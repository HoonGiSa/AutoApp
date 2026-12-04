// 관리자 화면: 계정 목록·검색, 계정별 역할·사용 여부·이용 가능 기능·훈비스 사용 설정.
// 지금은 로그인이 없어서 로컬 개발 화면에서만 예시 데이터로 보여줍니다.
import {createAccountStore} from '/admin/accounts.js';
import {isAdminPreview, loadModules, hueAt, toast} from '/shell.js';

const $ = id => document.getElementById(id);
const store = createAccountStore(localStorage);
let modules = [];
let editingId = null;

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

const dateText = iso => new Date(iso).toLocaleDateString('ko-KR', {year: 'numeric', month: 'long', day: 'numeric'});
function seenText(iso) {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return days <= 0 ? '오늘 접속' : `${days}일 전 접속`;
}

// 계정마다 고정 색 (아이디 번호로 고름)
const accountHue = account => hueAt([...account.id].reduce((t, c) => t + c.charCodeAt(0), 0));

function avatar(account, large = false) {
  const span = el('span', `avatar ${accountHue(account)}` + (large ? ' large' : ''), account.name.slice(0, 1));
  span.setAttribute('aria-hidden', 'true');
  return span;
}

// ── 목록 ──

async function renderSummary() {
  const s = await store.summary();
  $('stat-total').textContent = s.total;
  $('stat-active').textContent = s.active;
  $('stat-suspended').textContent = s.suspended;
}

async function renderList() {
  const query = $('account-search').value;
  const filter = document.querySelector('input[name="filter"]:checked').value;
  let items;
  try {
    items = await store.list({query, filter});
  } catch (error) {
    toast(error.message);
    return;
  }
  $('list-label').textContent = `계정 ${items.length}개`;
  if (!items.length) {
    $('accounts').replaceChildren(el('p', 'widget-empty list-empty', '조건에 맞는 계정이 없어요.'));
    return;
  }
  $('accounts').replaceChildren(...items.map(account => {
    const row = el('button', 'row account-row');
    row.type = 'button';
    const text = el('span', 'row-text');
    // 역할: 관리자는 눈에 띄게 강조색·굵은 글씨로 (admin.css .role-admin)
    const isAdmin = account.role === 'admin';
    const role = el('span', isAdmin ? 'role-admin' : '', isAdmin ? '관리자' : '일반');
    const meta = el('small', '');
    meta.append(`@${account.login} · `, role, ` · ${seenText(account.lastSeenAt)}`);
    text.append(el('strong', '', account.name), meta);
    const badge = el('span', 'status-badge ' + account.status, account.status === 'active' ? '사용' : '정지');
    row.append(avatar(account), text, badge, el('span', 'chevron', '›'));
    row.onclick = () => openAccount(account.id);
    return row;
  }));
}

let searchTimer;
$('account-search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderList, 150);
});
for (const radio of document.querySelectorAll('input[name="filter"]')) radio.onchange = renderList;

$('reset-sample').onclick = async () => {
  await store.reset();
  await Promise.all([renderSummary(), renderList()]);
  toast('예시 데이터를 처음 상태로 되돌렸어요.');
};

// ── 계정 상세 ──

async function openAccount(id) {
  const account = await store.get(id);
  if (!account) return toast('계정을 찾을 수 없어요.');
  editingId = id;
  $('sheet-avatar').textContent = account.name.slice(0, 1);
  $('sheet-avatar').className = `avatar large ${accountHue(account)}`;
  $('sheet-name').textContent = account.name;
  $('sheet-login').textContent = '@' + account.login;
  for (const radio of document.querySelectorAll('input[name="role"]')) radio.checked = radio.value === account.role;
  $('field-active').checked = account.status === 'active';
  $('field-assistant').checked = account.assistant;

  $('field-modules').replaceChildren(...(modules.length ? modules.map(module => {
    const row = el('label', 'row');
    const text = el('span', 'row-text');
    text.append(el('strong', '', module.name), el('small', '', module.description));
    const input = el('input', 'switch');
    input.type = 'checkbox';
    input.value = module.id;
    input.checked = account.modules.includes(module.id);
    row.append(text, input);
    return row;
  }) : [el('p', 'widget-empty list-empty', '기능 목록을 불러오지 못했어요.')]));

  $('sheet-meta').textContent = `가입 ${dateText(account.createdAt)} · ${seenText(account.lastSeenAt)}`;
  $('sheet-error').hidden = true;
  $('account-sheet').showModal();
}

$('sheet-cancel').onclick = () => $('account-sheet').close();

$('account-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await store.update(editingId, {
      role: document.querySelector('input[name="role"]:checked').value,
      status: $('field-active').checked ? 'active' : 'suspended',
      assistant: $('field-assistant').checked,
      modules: [...$('field-modules').querySelectorAll('input:checked')].map(input => input.value),
    });
    $('account-sheet').close();
    await Promise.all([renderSummary(), renderList()]);
    toast('계정 설정을 저장했어요.');
  } catch (error) {
    $('sheet-error').textContent = error.message;
    $('sheet-error').hidden = false;
  }
});

// ── 시작 ──

if (!isAdminPreview()) {
  $('admin-blocked').hidden = false;
} else {
  $('admin').hidden = false;
  modules = await loadModules().catch(() => []);
  await Promise.all([renderSummary(), renderList()]);
}
