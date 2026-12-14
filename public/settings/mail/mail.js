// 설정 › 메일: 지메일·네이버 메일을 앱 비밀번호로 연결·끊기. 서버 쪽은 core/mail/service.mjs.
// 앱 비밀번호는 연결할 때 한 번 서버로 보낼 뿐, 이 기기에 저장하지 않고 서버도 다시 돌려주지 않습니다.
import {getJson, postJson} from '/api.js';
import {loadMe, toast} from '/shell.js';
import {agoText} from '/settings/account/devices.js';

const $ = id => document.getElementById(id);

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

let max = 4;

function render({accounts, max: limit}) {
  max = limit;
  $('add-box').hidden = accounts.length >= max;
  if (!accounts.length) {
    const row = el('div', 'row');
    const text = el('span', 'row-text');
    text.append(el('strong', '', '아직 연결한 메일이 없어요'), el('small', '', '아래 ‘메일 연결하기’로 시작하세요'));
    row.append(text);
    return $('boxes').replaceChildren(row);
  }
  $('boxes').replaceChildren(...accounts.map(box => {
    const row = el('div', 'row');
    const text = el('span', 'row-text');
    text.append(el('strong', '', box.address), el('small', '', `${box.name} · ${box.checkedAt ? `마지막 접속 ${agoText(box.checkedAt)}` : '아직 접속 전'}`));
    const check = el('button', 'pill-button small', '확인');
    check.type = 'button';
    check.onclick = async () => {
      check.disabled = true;
      try {
        render(await postJson('/api/mail/check', {id: box.id}));
        toast('잘 연결돼 있어요.');
      } catch (error) {
        toast(error.message);
        check.disabled = false;
      }
    };
    const remove = el('button', 'pill-button small danger', '끊기');
    remove.type = 'button';
    remove.onclick = async () => {
      if (!confirm(`${box.address} 연결을 끊을까요? 하루가 이 메일을 더 이상 보지 못해요. 구글·네이버의 앱 비밀번호도 따로 지워 주세요.`)) return;
      try {
        render(await postJson('/api/mail/disconnect', {id: box.id}));
        toast('연결을 끊었어요.');
      } catch (error) {
        toast(error.message);
      }
    };
    row.append(text, check, remove);
    return row;
  }));
}

const sheet = $('box-sheet');
const showError = message => { $('box-error').textContent = message || ''; $('box-error').hidden = !message; };

$('add-box').onclick = () => {
  $('box-form').reset();
  showError('');
  sheet.showModal();
};
$('box-cancel').onclick = () => sheet.close();
$('box-form').onsubmit = async event => {
  event.preventDefault();
  const provider = new FormData($('box-form')).get('provider');
  const save = $('box-save');
  save.disabled = true;
  save.textContent = '확인하는 중…';
  showError('');
  try {
    render(await postJson('/api/mail/connect', {provider, address: $('box-address').value, password: $('box-password').value}));
    $('box-password').value = '';
    sheet.close();
    toast('메일을 연결했어요.');
  } catch (error) {
    showError(error.message);
  } finally {
    save.disabled = false;
    save.textContent = '연결';
  }
};

// 안내의 주소: 누르면 복사
for (const item of document.querySelectorAll('.copyable')) {
  item.onclick = async () => {
    try { await navigator.clipboard.writeText(item.dataset.copy); toast('주소를 복사했어요.'); } catch { toast('복사하지 못했어요.'); }
  };
}

loadMe().then(async me => {
  const local = me.enabled === false && ['127.0.0.1', 'localhost'].includes(location.hostname);
  const allowed = local || me.account?.role === 'admin' || me.account?.features?.includes('hunbis');
  $('mail-off').hidden = allowed;
  $('mail-on').hidden = !allowed;
  if (!allowed) return;
  try { render(await getJson('/api/mail/accounts')); } catch (error) { toast(error.message); }
});
