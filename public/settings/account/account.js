// 설정 › 계정 정보: 이름 바꾸기, 로그인 방법(연결 끊기), 로그인된 기기(기기별·다른 기기 모두 로그아웃), 이 기기 로그아웃.
import {getJson, postJson} from '/api.js';
import {loadMe, toast} from '/shell.js';
import {clearSyncedData} from '/sync.js';
import {agoText, deviceName} from '/settings/account/devices.js';

const $ = id => document.getElementById(id);

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function rowButton(label, onClick, className = '') {
  const button = el('button', `pill-button small ${className}`.trim(), label);
  button.type = 'button';
  button.onclick = onClick;
  return button;
}

async function render() {
  const {account, loginMethods, sessions} = await getJson('/api/account');
  $('account-name').textContent = account.name;
  $('account-email').textContent = account.email;
  $('account-role').textContent = account.role === 'admin' ? '관리자' : '일반';
  $('account-role').classList.toggle('role-admin', account.role === 'admin');

  $('login-methods').replaceChildren(...loginMethods.map(method => {
    const row = el('div', 'row');
    const text = el('span', 'row-text');
    text.append(el('strong', '', `${method.providerName} · ${method.label}`), el('small', '', `연결 ${agoText(method.createdAt)} · 마지막 사용 ${agoText(method.lastUsedAt ?? method.createdAt)}`));
    row.append(text);
    if (loginMethods.length > 1) {
      row.append(rowButton('연결 끊기', async () => {
        if (!confirm(`${method.providerName}(${method.label}) 연결을 끊을까요? 이 방법으로는 더 이상 로그인할 수 없어요.`)) return;
        await act(() => postJson('/api/account/login-methods/delete', {id: method.id}), '연결을 끊었어요.');
      }, 'danger'));
    }
    return row;
  }));

  $('sessions').replaceChildren(...sessions.map(session => {
    const row = el('div', 'row');
    const text = el('span', 'row-text');
    const title = el('strong', '', deviceName(session.userAgent));
    if (session.current) title.append(el('span', 'tag', '이 기기'));
    text.append(title, el('small', '', `로그인 ${agoText(session.createdAt)} · 마지막 사용 ${agoText(session.lastSeenAt)}`));
    row.append(text);
    if (!session.current) {
      row.append(rowButton('로그아웃', async () => {
        await act(() => postJson('/api/account/sessions/delete', {id: session.id}), '그 기기에서 로그아웃했어요.');
      }));
    }
    return row;
  }));
  $('logout-others').hidden = sessions.length < 2;
}

async function act(fn, message) {
  try {
    await fn();
    toast(message);
    await render();
  } catch (error) {
    toast(error.message);
  }
}

// ── 이름 바꾸기 (시트) ──
$('edit-name').onclick = () => {
  $('name-input').value = $('account-name').textContent;
  $('name-error').hidden = true;
  $('name-sheet').showModal();
};
$('name-cancel').onclick = () => $('name-sheet').close();
$('name-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    await postJson('/api/account/name', {name: $('name-input').value});
    $('name-sheet').close();
    toast('이름을 바꿨어요.');
    await render();
  } catch (error) {
    $('name-error').textContent = error.message;
    $('name-error').hidden = false;
  }
});

$('logout-others').onclick = async () => {
  if (!confirm('이 기기만 남기고 다른 기기에서 모두 로그아웃할까요?')) return;
  await act(() => postJson('/api/account/sessions/delete-others'), '다른 기기에서 모두 로그아웃했어요.');
};

$('logout').onclick = async () => {
  if (!confirm('이 기기에서 로그아웃할까요?')) return;
  try {
    await clearSyncedData(); // 못 보낸 값을 보내고, 이 기기에 남은 내 설정·위젯·저장한 길을 지움
    await postJson('/api/auth/logout');
    sessionStorage.clear();
    location.replace('/login/');
  } catch (error) {
    toast(error.message);
  }
};

// ── 시작 ──
const me = await loadMe();
if (me.enabled === false) {
  $('account-off').hidden = false;
} else {
  $('account').hidden = false;
  await render().catch(error => toast(error.message));
}
