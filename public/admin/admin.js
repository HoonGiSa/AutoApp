// 관리자 화면: 계정 목록·검색, 계정별 역할·사용 여부·이용 가능 기능·하루 사용·로그인 방법, 가입 허용 목록(초대).
// 데이터는 서버 DB에서 오고, 서버가 관리자인지 검사합니다 (core/auth/routes.mjs).
import * as api from '/admin/accounts.js';
import {loadMe, loadModules, hueAt, toast} from '/shell.js';
import {agoText} from '/settings/account/devices.js';

const $ = id => document.getElementById(id);
const HUNBIS = 'hunbis';
let modules = [];
let editing = null; // 시트에서 보고 있는 계정

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

const dateText = ms => new Date(ms).toLocaleDateString('ko-KR', {year: 'numeric', month: 'long', day: 'numeric'});
const seenText = ms => (ms ? `${agoText(ms)} 로그인` : '로그인 전');

// 계정마다 고정 색 (ID로 고름)
const accountHue = account => hueAt([...account.id].reduce((t, c) => t + c.charCodeAt(0), 0));

function avatar(account) {
  const span = el('span', `avatar ${accountHue(account)}`, account.name.slice(0, 1));
  span.setAttribute('aria-hidden', 'true');
  return span;
}

function roleText(role) {
  const isAdmin = role === 'admin';
  return el('span', isAdmin ? 'role-admin' : '', isAdmin ? '관리자' : '일반'); // 관리자는 강조색·굵게
}

// ── 목록 ──

async function renderList() {
  let data;
  try {
    data = await api.listAccounts({query: $('account-search').value, filter: document.querySelector('input[name="filter"]:checked').value});
  } catch (error) {
    toast(error.message);
    return;
  }
  const {accounts, summary} = data;
  $('stat-total').textContent = summary.total;
  $('stat-active').textContent = summary.active;
  $('stat-suspended').textContent = summary.disabled;
  $('list-label').textContent = `계정 ${accounts.length}개`;
  if (!accounts.length) {
    $('accounts').replaceChildren(el('p', 'widget-empty list-empty', '조건에 맞는 계정이 없어요.'));
    return;
  }
  $('accounts').replaceChildren(...accounts.map(account => {
    const row = el('button', 'row account-row');
    row.type = 'button';
    const text = el('span', 'row-text');
    const meta = el('small', '');
    meta.append(`${account.email} · `, roleText(account.role), ` · ${seenText(account.lastLoginAt)}`);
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
  searchTimer = setTimeout(renderList, 200);
});
for (const radio of document.querySelectorAll('input[name="filter"]')) radio.onchange = renderList;

// ── 가입 허용 목록 ──

function renderInvites(invites) {
  $('invites').replaceChildren(...invites.map(invite => {
    const row = el('div', 'row');
    const text = el('span', 'row-text');
    const meta = el('small', '');
    meta.append(roleText(invite.role), invite.acceptedAt ? ` · ${invite.acceptedName || ''} 가입함 (${agoText(invite.acceptedAt)})` : ` · 가입 기다리는 중 · ${agoText(invite.createdAt)} 초대`);
    text.append(el('strong', '', invite.email), meta);
    row.append(text);
    if (!invite.acceptedAt) {
      const remove = el('button', 'pill-button small danger', '취소');
      remove.type = 'button';
      remove.onclick = async () => {
        if (!confirm(`${invite.email} 초대를 취소할까요?`)) return;
        try {
          renderInvites(await api.removeInvite(invite.email));
          toast('초대를 취소했어요.');
        } catch (error) {
          toast(error.message);
        }
      };
      row.append(remove);
    }
    return row;
  }));
}

// 초대 링크 = 지금 접속한 하루 주소(로그인 화면으로 이어짐). 초대마다 다른 링크는 없고, 가입은 허용 목록의 이메일로 막습니다.
const inviteLink = location.origin + '/';
$('invite-link').textContent = inviteLink;
$('copy-invite-link').onclick = async () => {
  try {
    await navigator.clipboard.writeText(inviteLink);
    toast('초대 링크를 복사했어요.');
  } catch {
    // 클립보드가 막힌 경우(http 접속 등): 주소를 선택해 두어 직접 복사할 수 있게
    getSelection().selectAllChildren($('invite-link'));
    toast('복사가 막혀 있어요. 선택된 주소를 길게 눌러 복사해 주세요.');
  }
};

$('invite-form').addEventListener('submit', async event => {
  event.preventDefault();
  const email = $('invite-email').value;
  try {
    renderInvites(await api.addInvite(email, document.querySelector('input[name="invite-role"]:checked').value));
    $('invite-email').value = '';
    toast(`${email.trim()}을(를) 초대했어요. 그 구글 계정으로 로그인하면 가입돼요.`);
  } catch (error) {
    toast(error.message);
  }
});

// ── 계정 상세 (시트) ──

function switchRow(title, detail, {value, checked}) {
  const row = el('label', 'row');
  const text = el('span', 'row-text');
  text.append(el('strong', '', title), el('small', '', detail));
  const input = el('input', 'switch');
  input.type = 'checkbox';
  input.value = value;
  input.checked = checked;
  row.append(text, input);
  return row;
}

async function openAccount(id) {
  let detail;
  try {
    detail = await api.getAccount(id);
  } catch (error) {
    return toast(error.message);
  }
  const {account, loginMethods, sessions} = detail;
  editing = account;
  $('sheet-avatar').textContent = account.name.slice(0, 1);
  $('sheet-avatar').className = `avatar large ${accountHue(account)}`;
  $('sheet-name').textContent = account.name;
  $('sheet-email').textContent = account.email;
  for (const radio of document.querySelectorAll('input[name="role"]')) radio.checked = radio.value === account.role;
  $('field-active').checked = account.status === 'active';
  $('field-assistant').checked = account.features.includes(HUNBIS);
  // 관리자는 스위치가 꺼져 있어도 다 쓸 수 있음(서버 canUse) → 헷갈리지 않게 안내
  const adminNote = () => { $('admin-note').hidden = document.querySelector('input[name="role"]:checked')?.value !== 'admin'; };
  for (const radio of document.querySelectorAll('input[name="role"]')) radio.onchange = adminNote;
  adminNote();

  $('field-modules').replaceChildren(...(modules.length
    ? modules.map(module => switchRow(module.name, module.description, {value: module.id, checked: account.features.includes(module.id)}))
    : [el('p', 'widget-empty list-empty', '기능 목록을 불러오지 못했어요.')]));

  $('field-logins').replaceChildren(...(loginMethods.length ? loginMethods.map(method => {
    const row = el('div', 'row');
    const text = el('span', 'row-text');
    text.append(el('strong', '', `${method.providerName} · ${method.label}`), el('small', '', `연결 ${dateText(method.createdAt)} · 마지막 사용 ${agoText(method.lastUsedAt ?? method.createdAt)}`));
    const unlink = el('button', 'pill-button small danger', '연결 끊기');
    unlink.type = 'button';
    unlink.onclick = async () => {
      const last = loginMethods.length === 1;
      if (!confirm(`${account.name}님의 ${method.providerName}(${method.label}) 연결을 끊을까요?${last ? ' 마지막 로그인 방법이라 이 계정은 더 이상 로그인할 수 없고, 모든 기기에서 로그아웃돼요.' : ''}`)) return;
      try {
        await api.unlinkLoginMethod(account.id, method.id);
        toast('연결을 끊었어요.');
        await openAccount(account.id);
      } catch (error) {
        toast(error.message);
      }
    };
    row.append(text, unlink);
    return row;
  }) : [el('p', 'widget-empty list-empty', '연결된 로그인 방법이 없어요. 이 계정은 로그인할 수 없어요.')]));

  $('sheet-meta').textContent = `가입 ${dateText(account.createdAt)} · ${seenText(account.lastLoginAt)} · 로그인된 기기 ${sessions}대`;
  // 계정 삭제: 정지된 다른 사람 계정만 (서버도 같은 검사)
  const self = account.id === me.account?.id;
  const deletable = !self && account.status === 'disabled';
  $('delete-account').disabled = !deletable;
  $('delete-note').textContent = self ? '자기 계정은 지울 수 없어요'
    : deletable ? '대화·첨부 파일·저장한 정보·하루 비서 에이전트까지 모두 지워지고 되돌릴 수 없어요'
    : "먼저 '계정 사용'을 끄고 저장하면 지울 수 있어요";
  $('sheet-error').hidden = true;
  if (!$('account-sheet').open) $('account-sheet').showModal();
}

// 시트에서 고른 값 (저장할 내용)
function formValues() {
  const features = [...$('field-modules').querySelectorAll('input:checked')].map(input => input.value);
  if ($('field-assistant').checked) features.push(HUNBIS);
  return {
    role: document.querySelector('input[name="role"]:checked').value,
    status: $('field-active').checked ? 'active' : 'disabled',
    features,
  };
}

// 열었을 때와 달라졌는지 (기능 목록을 못 불러왔으면 기능은 비교하지 않음)
function changed() {
  if (!editing) return false;
  const now = formValues();
  const sameFeatures = (list, other) => [...list].sort().join() === [...other].sort().join();
  const before = modules.length ? editing.features : editing.features.filter(f => f === HUNBIS);
  return now.role !== editing.role || now.status !== editing.status || !sameFeatures(now.features, before);
}

async function save() {
  await api.updateAccount(editing.id, formValues());
  editing = null;
  await renderList();
  toast('계정 설정을 저장했어요.');
}

$('sheet-cancel').onclick = () => {
  editing = null;
  $('account-sheet').close();
};

// 끌어내리기·바깥 누르기로 닫았는데 바꾼 게 있으면 저장할지 물음 (저장 버튼이 맨 아래라 놓치기 쉬움)
$('account-sheet').addEventListener('close', async () => {
  if (!changed()) return;
  if (!confirm(`${editing.name}님의 계정 설정을 바꿨어요. 저장할까요?`)) {
    editing = null;
    return;
  }
  try {
    await save();
  } catch (error) {
    toast(error.message);
  }
});

$('delete-account').onclick = async () => {
  const target = editing;
  const typed = prompt(`${target.name}님의 계정을 완전히 지울까요?\n대화·첨부 파일·저장한 정보·하루 비서 에이전트까지 모두 지워지고 되돌릴 수 없어요.\n지우려면 이름 "${target.name}"을 그대로 입력하세요.`);
  if (typed === null) return;
  if (typed.trim() !== target.name) return toast('이름이 달라서 지우지 않았어요.');
  try {
    await api.deleteAccount(target.id);
    editing = null;
    $('account-sheet').close();
    await renderList();
    toast(`${target.name}님의 계정을 지웠어요.`);
  } catch (error) {
    $('sheet-error').textContent = error.message;
    $('sheet-error').hidden = false;
  }
};

$('account-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await save();
    $('account-sheet').close();
  } catch (error) {
    $('sheet-error').textContent = error.message;
    $('sheet-error').hidden = false;
  }
});

// ── 시작 ──

const me = await loadMe();
if (me.account?.role === 'admin') {
  $('admin').hidden = false;
  modules = await loadModules().catch(() => []); // 관리자는 모든 기능을 받음
  await Promise.all([renderList(), api.listInvites().then(renderInvites).catch(error => toast(error.message))]);
} else {
  $('admin-blocked').hidden = false;
  if (me.enabled === false) $('admin-blocked-detail').textContent = `구글 로그인을 켜면 실제 계정을 관리할 수 있어요. 서버 .env 설정 필요: ${me.missing.join(', ')}`;
}
