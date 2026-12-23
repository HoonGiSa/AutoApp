// 미니앱 화면: 주소의 ?app=<id> 앱을 가둔 틀(host.js)에 띄움. 고치기는 하루에게 말로, 되돌리기·지우기는 여기서도.
import {getJson, postJson} from '/api.js';
import {toast} from '/shell.js';
import {openMini} from '/hunbis/mini/host.js';
import {markSeen} from '/hunbis/mini/seen.js';

const $ = id => document.getElementById(id);
const id = new URLSearchParams(location.search).get('app') || '';
const stage = $('mini-stage');
const menu = $('menu-sheet');
let app = null;
let open = null;
let leaves = 0;

// 자판이 올라오면 그만큼 줄여서 입력칸이 가리지 않게
const view = window.visualViewport;
view?.addEventListener('resize', () => { document.documentElement.style.setProperty('--mini-height', `${Math.round(view.height)}px`); scrollTo(0, 0); });

const say = text => { location.href = `/hunbis/?${new URLSearchParams({say: text})}`; };
const status = text => stage.replaceChildren(Object.assign(document.createElement('p'), {className: 'mini-status', textContent: text}));

// 한 번 더 묻는 시트 → 눌렀으면 true
function ask({title, text, yes}) {
  const sheet = $('ask-sheet');
  $('ask-title').textContent = title;
  $('ask-text').textContent = text;
  $('ask-yes').textContent = yes;
  return new Promise(resolve => {
    let answer = false;
    $('ask-yes').onclick = () => { answer = true; sheet.close(); };
    $('ask-no').onclick = () => sheet.close();
    sheet.addEventListener('close', () => resolve(answer), {once: true});
    sheet.showModal();
  });
}

// 위쪽 막대를 앱의 바탕색으로 (글자는 밝기에 맞춰 검정·흰색)
function tint(color) {
  const [r, g, b] = color.match(/[\d.]+/g).map(Number);
  const page = document.querySelector('.mini-page');
  page.style.background = color;
  page.classList.add('tinted');
  page.style.color = r * .299 + g * .587 + b * .114 < 140 ? 'white' : 'black';
}

function show() {
  open?.close();
  $('mini-broken').hidden = true;
  open = openMini(stage, id, {
    onTint: tint,
    onSeen: rev => markSeen(id, rev),
    onBroken: text => { $('mini-broken').hidden = false; $('mini-broken').dataset.error = text; },
    onLeave: () => {
      leaves += 1;
      if (leaves > 3) { open.close(); status('앱이 바깥으로 나가려고 해서 멈췄어요.'); return; }
      toast('바깥으로 나가려는 것을 막았어요.');
      show();
    },
    onEdited: () => { toast('앱이 새로 바뀌었어요.'); start(); },
    onError: text => toast(text),
    openLink: async href => {
      if (!await ask({title: '링크 열기', text: `${new URL(href).host} 을(를) 열까요?`, yes: '열기'})) return false;
      window.open(href, '_blank', 'noopener,noreferrer');
      return true;
    },
  });
}

const when = at => new Intl.DateTimeFormat('ko-KR', {timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit'}).format(at);
const labelOf = version => (version.kind === 'restore' ? '되돌리기 전' : `'${version.note || '고치기'}' 전`);
function drawMenu(versions) {
  $('menu-title').textContent = app.name;
  $('menu-about').textContent = app.about;
  $('versions-note').textContent = versions.length ? '화면과 적어 둔 내용이 함께 그때로 돌아가요.' : '아직 되돌릴 것이 없어요. 앱을 고치거나 하루가 내용을 바꾸면 그 전 모습이 여기에 남아요.';
  $('versions').replaceChildren(...versions.map(version => {
    const row = Object.assign(document.createElement('div'), {className: 'row'});
    const text = Object.assign(document.createElement('span'), {className: 'row-text'});
    text.append(Object.assign(document.createElement('strong'), {textContent: labelOf(version)}), Object.assign(document.createElement('small'), {textContent: when(version.createdAt)}));
    const back = Object.assign(document.createElement('button'), {type: 'button', className: 'text-button', textContent: '되돌리기'});
    back.addEventListener('click', async () => {
      if (!await ask({title: '되돌릴까요?', text: `${when(version.createdAt)} 모습으로 돌아가요. 그 뒤에 적은 내용은 빠지지만, 지금 모습도 남겨 두니 다시 돌아올 수 있어요.`, yes: '되돌리기'})) return;
      try {
        await open?.saved();
        await postJson('/api/mini/restore', {id, version: version.id});
        menu.close();
        toast('되돌렸어요.');
        start();
      } catch (error) { toast(error.message); }
    });
    row.append(text, back);
    return row;
  }));
}

const fetchApp = () => getJson(`/api/mini/app?${new URLSearchParams({id})}`);
async function start() {
  try {
    ({app} = await fetchApp());
    $('mini-name').textContent = app.name;
    document.title = `${app.name} · 하루`;
    $('mini-more').disabled = false;
    show();
  } catch (error) {
    open?.close();
    status(error.message);
  }
}

$('mini-more').addEventListener('click', async () => {
  try {
    const got = await fetchApp();
    app = got.app;
    drawMenu(got.versions);
    menu.showModal();
  } catch (error) { toast(error.message); }
});
$('menu-edit').addEventListener('click', () => say(`'${app.name}' 앱 고쳐 줘: `));
$('mini-fix').addEventListener('click', () => say(`'${app.name}' 앱을 쓰다가 오류가 났어요. 고쳐 주세요. (오류: ${$('mini-broken').dataset.error})`));
$('menu-delete').addEventListener('click', async () => {
  if (!await ask({title: `'${app.name}' 앱을 지울까요?`, text: '화면과 적어 둔 내용이 모두 사라지고 되돌릴 수 없어요.', yes: '지우기'})) return;
  try {
    await postJson('/api/mini/delete', {id});
    open?.close();
    location.replace('/hunbis/?panel');
  } catch (error) { toast(error.message); }
});
if (id) start(); else location.replace('/hunbis/?panel');
