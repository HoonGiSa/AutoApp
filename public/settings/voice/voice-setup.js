// 설정 › 음성 대화: 말로 하루를 불러 바로 대화하는 방법을 폰 종류별로 안내.
//   아이폰 = 시리 단축어(시리 전용 토큰 만들기·끊기와 단축어 만드는 법, 서버 core/hunbis/siri.mjs)
//   안드로이드 = 따로 설치하는 '하루 음성' 앱(/voice/) — 하루 앱(설치한 웹앱) 안에는 크롬의 '앱 설치' 메뉴가 없어 주소를 복사해 크롬에서 열게 함
// 토큰 원문은 만들 때 한 번만 보여 줍니다 (서버에는 해시만 저장).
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

async function render() {
  const {tokens} = await getJson('/api/hunbis/siri/tokens');
  if (!tokens.length) {
    const row = el('div', 'row');
    const text = el('span', 'row-text');
    text.append(el('strong', '', '아직 토큰이 없어요'), el('small', '', '아래 ‘새 토큰 만들기’로 시작하세요'));
    row.append(text);
    $('tokens').replaceChildren(row);
    return;
  }
  $('tokens').replaceChildren(...tokens.map(token => {
    const row = el('div', 'row');
    const text = el('span', 'row-text');
    text.append(el('strong', '', token.name), el('small', '', `${token.prefix}… · 만든 때 ${agoText(token.createdAt)} · ${token.lastUsedAt ? `마지막 사용 ${agoText(token.lastUsedAt)}` : '아직 안 씀'}`));
    const revoke = el('button', 'pill-button small danger', '끊기');
    revoke.type = 'button';
    revoke.onclick = async () => {
      if (!confirm(`‘${token.name}’ 토큰을 끊을까요? 이 토큰을 넣은 단축어는 더 이상 쓸 수 없어요.`)) return;
      try {
        await postJson('/api/hunbis/siri/revoke', {id: token.id});
        toast('토큰을 끊었어요.');
        render();
      } catch (error) {
        toast(error.message);
      }
    };
    row.append(text, revoke);
    return row;
  }));
}

$('new-token').onclick = async () => {
  const name = prompt('토큰 이름 (예: 내 아이폰)', '내 아이폰');
  if (name === null) return;
  try {
    const made = await postJson('/api/hunbis/siri/token', {name});
    $('token-value').textContent = made.token;
    $('token-card').hidden = false;
    $('token-card').scrollIntoView({behavior: 'smooth', block: 'center'});
    render();
  } catch (error) {
    toast(error.message);
  }
};

async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('복사하지 못했어요. 길게 눌러 직접 복사해 주세요.');
  }
}
$('copy-token').onclick = () => copy($('token-value').textContent, '토큰을 복사했어요.');

const askUrl = `${location.origin}/api/hunbis/ask`;
$('ask-url').textContent = askUrl;
$('ask-url').onclick = () => copy(askUrl, '주소를 복사했어요.');
const wakeUrl = `${location.origin}/api/hunbis/siri/wake`;
$('wake-url').textContent = wakeUrl;
$('wake-url').onclick = () => copy(wakeUrl, '주소를 복사했어요.');

const voiceUrl = `${location.origin}/voice/`;
$('voice-url').textContent = voiceUrl;
$('copy-url').onclick = () => copy(voiceUrl, '주소를 복사했어요. 크롬 주소 칸에 붙여 넣으세요.');

// 폰 종류: 지금 폰에 맞는 쪽을 먼저 보여 주고, 위 단추로 바꿔 볼 수 있음 (설정이 아니라 보기만 바꾸는 것이라 저장하지 않음)
const isAndroid = /Android/i.test(navigator.userAgent);
function showPhone(kind) {
  $('ios-part').hidden = kind !== 'ios';
  $('android-part').hidden = kind !== 'android';
}
for (const radio of document.querySelectorAll('input[name="phone"]')) {
  radio.checked = radio.value === (isAndroid ? 'android' : 'ios');
  radio.onchange = () => showPhone(radio.value);
}
showPhone(isAndroid ? 'android' : 'ios');

loadMe().then(me => {
  const local = me.enabled === false && ['127.0.0.1', 'localhost'].includes(location.hostname);
  const allowed = local || me.account?.role === 'admin' || Boolean(me.account?.features?.includes('hunbis'));
  $('voice-on').hidden = !allowed;
  $('voice-off').hidden = allowed;
  if (allowed) render().catch(error => toast(error.message));
});
