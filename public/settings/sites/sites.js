// 설정 › 사이트 로그인: 하루가 대신 일할 브라우저(이 계정 전용)의 화면을 열어 사용자가 직접 로그인합니다. 서버 쪽은 core/hunbis/browser-view.mjs.
// 화면 창 비밀번호는 주소 조각(#)으로만 넘겨 서버 기록에 남지 않게 합니다.
import {getJson, postJson} from '/api.js';
import {loadMe, toast} from '/shell.js';

const $ = id => document.getElementById(id);

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function off(title, note) {
  $('sites-off-title').textContent = title;
  $('sites-off-note').textContent = note;
  $('sites-off').hidden = false;
  $('sites-on').hidden = true;
}

function render(sites) {
  $('sites').replaceChildren(...sites.map(site => {
    const row = el('button', 'row row-button');
    row.type = 'button';
    const text = el('span', 'row-text');
    text.append(el('strong', '', `${site.name} 로그인 화면 열기`), el('small', '', '하루의 브라우저에서 직접 로그인'));
    row.append(text);
    row.onclick = async () => {
      for (const button of $('sites').querySelectorAll('button')) button.disabled = true;
      $('sites-wait').hidden = false;
      try {
        const {view, password} = await postJson('/api/browser/open', {site: site.id});
        location.href = `${view}#password=${encodeURIComponent(password)}`;
      } catch (error) {
        toast(error.message);
        $('sites-wait').hidden = true;
        for (const button of $('sites').querySelectorAll('button')) button.disabled = false;
      }
    };
    return row;
  }));
}

loadMe().then(async me => {
  const allowed = me.account?.role === 'admin' || me.account?.features?.includes('hunbis');
  if (!allowed) return off('하루 권한이 필요해요', '관리자에게 하루를 켜 달라고 요청하세요.');
  try {
    const {available, sites} = await getJson('/api/browser/sites');
    if (!available) return off('아직 쓸 수 없어요', '이 서버에 하루 전용 브라우저가 준비되지 않았어요.');
    $('sites-on').hidden = false;
    render(sites);
  } catch (error) {
    off('불러오지 못했어요', error.message);
  }
});

// 뒤로 돌아왔을 때 버튼이 꺼진 채 남지 않게
window.addEventListener('pageshow', () => {
  $('sites-wait').hidden = true;
  for (const button of $('sites').querySelectorAll('button')) button.disabled = false;
});
