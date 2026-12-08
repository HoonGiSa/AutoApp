// 설정 › 홈 화면 위젯: 위젯 전용 토큰 만들기·끊기와 아이폰 Scriptable 스크립트 복사. 서버 쪽은 core/widget.mjs.
// 스크립트(haru-calendar.js)는 이 화면에서 하루 주소와 방금 만든 토큰을 채워 복사합니다. 토큰 원문은 만들 때 한 번만 받습니다.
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

let template = ''; // 스크립트 원본 (복사는 누른 순간에 바로 해야 아이폰이 허락해서 미리 받아 둠)
let freshToken = '';

// 스크립트에 하루 주소와 토큰 채우기
export function fillScript(source, {origin, token}) {
  return source.replace('__HARU_URL__', origin).replace('__HARU_TOKEN__', token);
}

async function render() {
  const {tokens} = await getJson('/api/widget/tokens');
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
      if (!confirm(`‘${token.name}’ 토큰을 끊을까요? 이 토큰을 넣은 위젯은 더 이상 달력을 받지 못해요.`)) return;
      try {
        await postJson('/api/widget/revoke', {id: token.id});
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

if (typeof document !== 'undefined') {
  $('new-token').onclick = async () => {
    const name = prompt('토큰 이름 (예: 내 아이폰 위젯)', '내 아이폰 위젯');
    if (name === null) return;
    try {
      const made = await postJson('/api/widget/token', {name});
      freshToken = made.token;
      $('token-value').textContent = made.token;
      $('token-card').hidden = false;
      $('script-note').textContent = '방금 만든 토큰이 들어간 스크립트(아이폰 Scriptable에 붙여 넣기)나 위젯 주소(안드로이드 위젯 앱에 붙여 넣기)를 복사해요.';
      $('copy-script').disabled = !template;
      $('copy-link').disabled = false;
      $('copy-script').scrollIntoView({behavior: 'smooth', block: 'center'});
      render();
    } catch (error) {
      toast(error.message);
    }
  };

  $('copy-script').onclick = async () => {
    if (!template || !freshToken) return;
    try {
      await navigator.clipboard.writeText(fillScript(template, {origin: location.origin, token: freshToken}));
      toast('스크립트를 복사했어요. Scriptable에 붙여 넣으세요.');
    } catch {
      toast('복사하지 못했어요. 다시 눌러 주세요.');
    }
  };

  // 안드로이드: 위젯 화면 주소. 토큰은 # 뒤에 둬서 서버 기록에 남지 않음
  $('copy-link').onclick = async () => {
    if (!freshToken) return;
    try {
      await navigator.clipboard.writeText(`${location.origin}/widget/calendar/#t=${freshToken}`);
      toast('위젯 주소를 복사했어요. 위젯 앱의 주소 칸에 붙여 넣으세요.');
    } catch {
      toast('복사하지 못했어요. 다시 눌러 주세요.');
    }
  };

  fetch('/settings/widget/haru-calendar.js').then(response => (response.ok ? response.text() : '')).then(text => {
    template = text;
    if (freshToken && template) $('copy-script').disabled = false;
  }).catch(() => {});

  loadMe().then(me => {
    const local = me.enabled === false && ['127.0.0.1', 'localhost'].includes(location.hostname);
    const allowed = local || me.account?.role === 'admin' || Boolean(me.account?.features?.includes('calendar'));
    $('widget-on').hidden = !allowed;
    $('widget-off').hidden = allowed;
    if (allowed) render().catch(error => toast(error.message));
  });
}
