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
let share = null;   // 같이 쓰기 {own, owner, me, people, members, others, copyOk}
let notice = null;  // 알림 {changes, alarms, devices, paused, list}
let sources = null; // 하루 자료를 봐도 되는지 {asked: [{what, name, allowed}], share}
let ai = null;      // 앱 안의 AI를 오늘 쓴 횟수 {used, max, all, allMax, left, full} (AI를 쓰는 앱만)
let mapAt = null;   // 지도 화면을 띄울 하루의 다른 주소
let open = null;
let leaves = 0;
let told = false;    // 알림이 꺼져 있다는 말은 한 번만

// 자판이 올라오면 그만큼 줄여서 입력칸이 가리지 않게
const view = window.visualViewport;
view?.addEventListener('resize', () => { document.documentElement.style.setProperty('--mini-height', `${Math.round(view.height)}px`); scrollTo(0, 0); });

const say = text => { location.href = `/hunbis/?${new URLSearchParams({say: text})}`; };
const status = text => stage.replaceChildren(Object.assign(document.createElement('p'), {className: 'mini-status', textContent: text}));

// 한 번 더 묻는 시트 → 눌렀으면 true. copy(글)를 주면 '사본' 고르기도 보이고, 눌렀을 때 {copy}를 돌려줌
let asked = Promise.resolve(); // 앱이 한꺼번에 여러 가지를 물어도 하나씩
const ask = options => { asked = asked.then(() => askNow(options)); return asked; };
function askNow({title, text, yes, no = '취소', copy = ''}) {
  const sheet = $('ask-sheet');
  $('ask-title').textContent = title;
  $('ask-text').textContent = text;
  $('ask-yes').textContent = yes;
  $('ask-no').textContent = no;
  $('ask-copy-row').hidden = !copy;
  $('ask-copy-text').textContent = copy;
  $('ask-copy').checked = false;
  return new Promise(resolve => {
    let answer = false;
    $('ask-yes').onclick = () => { answer = copy ? {copy: $('ask-copy').checked} : true; sheet.close(); };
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
    share: () => share,
    mapAt: () => mapAt,
    onGone: () => { open?.close(); $('mini-more').disabled = true; for (const sheet of document.querySelectorAll('dialog[open]')) sheet.close(); status('이제 볼 수 없는 앱이에요. 같이 쓰기가 끝났거나 만든 사람이 지웠어요.'); },
    onSeen: rev => markSeen(id, rev),
    onBroken: text => { $('mini-broken').hidden = false; $('mini-fix').hidden = app.own === false; // 고치는 것은 만든 사람만
      $('mini-broken').dataset.error = text; },
    onLeave: () => {
      leaves += 1;
      if (leaves > 3) { open.close(); status('앱이 바깥으로 나가려고 해서 멈췄어요.'); return; }
      toast('바깥으로 나가려는 것을 막았어요.');
      show();
    },
    onEdited: () => { toast('앱이 새로 바뀌었어요.'); start(); },
    onError: text => toast(text),
    onAllow: async what => {
      const yes = await ask({title: `${SOURCE[what].title} 보여 줄까요?`, text: `'${app.name}' 앱이 ${SOURCE[what].text}${withOthers() && what !== 'location' ? ' 같이 쓰는 사람에게는 각자 자기 것이 보여요.' : ''} 나중에 ⋯ 메뉴에서 바꿀 수 있어요.`, yes: '보여 주기', no: '안 보여 주기'});
      await allow(what, yes);
      return yes;
    },
    onAi: (left, full) => {
      ai = left;
      drawAi();
      if (full) openAi(full);
      else if (!ai.left) toast(`방금 것으로 ${ai.full === 'app' ? `이 앱의 오늘 AI ${ai.max}번` : `오늘 AI ${ai.allMax}번`}을 다 썼어요. 밤 12시에 다시 채워져요.`);
      else if (ai.left <= 3) toast(`오늘 이 앱에서 AI를 ${ai.left}번 더 쓸 수 있어요.`);
    },
    onLeak: async what => {
      const spot = what === 'share-here';
      if (spot ? sources?.shareHere : sources?.share) return true;
      const yes = await ask({title: `${spot ? '내 위치를' : '내 일정을'} 같이 쓰는 앱에 적을까요?`, text: `앱이 ${spot ? '지금 내 위치를' : '내 일정이나 길에 있는 글을'} 저장하려고 해요. 저장하면 같이 쓰는 ${withOthers()}명도 볼 수 있어요.`, yes: '적기', no: '적지 않기'});
      if (yes) await allow(what, true);
      return yes;
    },
    onNoPush: () => { if (!told) toast('알림은 걸었지만 지금은 울리지 않아요. ⋯ 메뉴의 알림을 확인해 주세요.'); told = true; },
    openLink: async href => {
      if (!await ask({title: '링크 열기', text: `${new URL(href).host} 을(를) 열까요?`, yes: '열기'})) return false;
      window.open(href, '_blank', 'noopener,noreferrer');
      return true;
    },
  });
}

const when = at => new Intl.DateTimeFormat('ko-KR', {timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit'}).format(at);
const labelOf = version => (version.kind === 'restore' ? '되돌리기 전' : `'${version.note || '고치기'}' 전`);
const withOthers = () => (share?.people?.length || 1) - 1; // 나 말고 함께 쓰는 사람 수
const forAll = () => (withOthers() ? ` 같이 쓰는 ${withOthers()}명에게도 적용돼요.` : '');
function drawMenu(versions) {
  $('menu-title').textContent = app.name;
  const own = app.own !== false;
  for (const name of ['menu-edit', 'versions-title', 'versions-note', 'versions', 'menu-delete']) $(name).hidden = !own;
  $('menu-share').hidden = !share;
  $('share-line').textContent = !share ? '' : !own ? `${share.owner}님이 만든 앱 · ${share.people.length}명이 함께` : withOthers() ? share.people.slice(1).map(one => one.name).join(', ') : share.members.length ? '초대를 보냈어요' : '가족을 초대할 수 있어요';
  $('menu-about').textContent = app.about;
  $('versions-note').textContent = versions.length ? '화면과 적어 둔 내용이 함께 그때로 돌아가요.' : '아직 되돌릴 것이 없어요. 앱을 고치거나 하루가 내용을 바꾸면 그 전 모습이 여기에 남아요.';
  $('versions').replaceChildren(...versions.map(version => {
    const row = Object.assign(document.createElement('div'), {className: 'row'});
    const text = Object.assign(document.createElement('span'), {className: 'row-text'});
    text.append(Object.assign(document.createElement('strong'), {textContent: labelOf(version)}), Object.assign(document.createElement('small'), {textContent: when(version.createdAt)}));
    const back = Object.assign(document.createElement('button'), {type: 'button', className: 'text-button', textContent: '되돌리기'});
    back.addEventListener('click', async () => {
      if (!await ask({title: '되돌릴까요?', text: `${when(version.createdAt)} 모습으로 돌아가요. 그 뒤에 적은 내용은 빠지지만, 지금 모습도 남겨 두니 다시 돌아올 수 있어요.${forAll()}`, yes: '되돌리기'})) return;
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

// 알림: 같이 쓰는 앱이거나 앱이 맡긴 알림이 있을 때만 보임
const LIST_MAX = 4;
function drawNotice() {
  const shared = withOthers() > 0;
  const tells = shared && notice?.together !== false; // 각자 자기 기록을 쓰는 앱은 서로의 변경을 안 알림
  const list = notice?.list || [];
  $('menu-notice').hidden = !notice || (!tells && !list.length);
  if (!notice) return;
  $('notice-changes-row').hidden = !tells;
  $('notice-alarms-row').hidden = !list.length;
  $('notice-off').hidden = notice.devices > 0;
  $('notice-changes').checked = notice.changes;
  $('notice-alarms').checked = notice.alarms;
  $('notice-list').textContent = [...(notice.paused ? ['예약 › 전부 멈춤이 켜져 있어 지금은 울리지 않아요.'] : []), ...list.slice(0, LIST_MAX).map(one => `${one.when} · ${one.text}${one.everyone && shared ? ' (모두에게)' : ''}`), ...(list.length > LIST_MAX ? [`그 밖에 ${list.length - LIST_MAX}개`] : [])].join('\n');
}
for (const what of ['changes', 'alarms']) $(`notice-${what}`).addEventListener('change', async event => {
  try { ({notice} = await postJson('/api/mini/notice', {id, [what]: event.target.checked})); } catch (error) { toast(error.message); }
  drawNotice();
});

// 앱 안의 AI: 남은 횟수를 위쪽 막대에 늘 보이고, 누르거나 다 쓰면 자세히
function drawAi() {
  const chip = $('mini-ai');
  chip.hidden = !ai;
  if (!ai) return;
  chip.textContent = `AI ${ai.left}`;
  chip.classList.toggle('low', ai.left <= 3);
  chip.setAttribute('aria-label', `오늘 이 앱에서 AI를 ${ai.left}번 더 쓸 수 있어요. 자세히 보기`);
}
function openAi(full = '') {
  $('ai-title').textContent = ai.left ? `오늘 AI를 ${ai.left}번 더 쓸 수 있어요` : '오늘 AI를 다 썼어요';
  $('ai-text').textContent = full || (ai.left ? (ai.allMax - ai.all < ai.max - ai.used ? '이 앱은 더 남았지만, 모든 앱을 합친 횟수가 먼저 끝나요. 밤 12시에 다시 채워져요.' : '밤 12시에 다시 채워져요.') : ai.full === 'app' ? '이 앱의 오늘 횟수를 다 썼어요. 밤 12시에 다시 채워져요. 다른 앱에서는 더 쓸 수 있어요.' : '모든 앱을 합친 오늘 횟수를 다 썼어요. 밤 12시에 다시 채워져요.');
  $('ai-bars').replaceChildren(...[['이 앱', ai.used, ai.max], ['모든 앱', ai.all, ai.allMax]].map(([name, used, max]) => {
    const bar = Object.assign(document.createElement('div'), {className: 'ai-bar'});
    const line = document.createElement('div');
    line.append(Object.assign(document.createElement('span'), {textContent: name}), Object.assign(document.createElement('strong'), {textContent: `${used} / ${max}번 썼어요`}));
    bar.append(line, Object.assign(document.createElement('progress'), {max, value: used, ariaLabel: `${name} ${max}번 가운데 ${used}번`}));
    return bar;
  }));
  if (!$('ai-sheet').open) $('ai-sheet').showModal();
}
$('mini-ai').addEventListener('click', async () => {
  try { ({ai = ai} = await fetchApp()); drawAi(); } catch { /* 아는 값으로 */ }
  openAi();
});

// 하루 자료(내 일정·저장한 길): 앱이 물어본 적 있는 것만 메뉴에서 켜고 끔
const SOURCE = {
  calendar: {title: '내 일정을', text: '내 캘린더 일정(제목·시간·장소)을 보려고 해요. 보기만 하고 바꾸지는 못해요.', hint: '제목·시간·장소를 봐요. 바꾸지는 못해요.'},
  transit: {title: '저장한 길을', text: '대중교통에 저장한 길과 도착 정보를 보려고 해요. 보기만 하고 바꾸지는 못해요.', hint: '길 이름과 실시간 도착 정보를 봐요.'},
  location: {title: '내 위치를', text: '지금 내 위치를 보려고 해요. 앱을 열어 둔 동안에만 보고, 앱에 저장하지 않으면 남지 않아요.', hint: '앱을 열어 둔 동안에만 봐요. 앱에 저장하지 않으면 남지 않아요.'},
  share: {hint: '끄면 앱이 내 일정을 저장하려 할 때 다시 물어봐요.'},
  'share-here': {hint: '끄면 앱이 내 위치를 저장하려 할 때 다시 물어봐요.'},
};
async function allow(what, yes) { ({sources} = await postJson('/api/mini/allow', {id, what, yes})); }
function drawSources() {
  const list = [...(sources?.asked || []), ...(sources?.share ? [{what: 'share', name: '내 일정을 이 앱에 적기', allowed: true}] : []), ...(sources?.shareHere ? [{what: 'share-here', name: '내 위치를 이 앱에 적기', allowed: true}] : [])];
  $('menu-sources').hidden = !list.length;
  $('menu-sources').replaceChildren(...list.map(one => {
    const row = Object.assign(document.createElement('label'), {className: 'row'});
    const text = Object.assign(document.createElement('span'), {className: 'row-text'});
    text.append(Object.assign(document.createElement('strong'), {textContent: one.what.startsWith('share') ? one.name : `${one.name} 보기`}), Object.assign(document.createElement('small'), {textContent: SOURCE[one.what].hint}));
    const box = Object.assign(document.createElement('input'), {type: 'checkbox', className: 'switch', checked: one.allowed});
    box.addEventListener('change', async () => {
      try { await allow(one.what, box.checked); show(); } catch (error) { toast(error.message); } // 앱을 다시 열어 바로 적용
      drawSources();
    });
    row.append(text, box);
    return row;
  }));
}

const fetchApp = () => getJson(`/api/mini/app?${new URLSearchParams({id})}`);
async function start() {
  try {
    ({app, share = null, sources = null, ai = null, mapAt = null} = await fetchApp());
    drawAi();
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
    share = got.share || null;
    notice = got.notice || null;
    sources = got.sources || null;
    ai = got.ai || null;
    drawAi();
    drawNotice();
    drawSources();
    drawMenu(got.versions);
    menu.showModal();
  } catch (error) { toast(error.message); }
});
$('menu-edit').addEventListener('click', () => say(`'${app.name}' 앱 고쳐 줘: `));
$('mini-fix').addEventListener('click', () => say(`'${app.name}' 앱을 쓰다가 오류가 났어요. 고쳐 주세요. (오류: ${$('mini-broken').dataset.error})`));
// ── 같이 쓰기 ─────────────────────────
function personRow(name, note, label, onPress) {
  const row = Object.assign(document.createElement('div'), {className: 'row'});
  const text = Object.assign(document.createElement('span'), {className: 'row-text'});
  text.append(Object.assign(document.createElement('strong'), {textContent: name}), ...(note ? [Object.assign(document.createElement('small'), {textContent: note})] : []));
  row.append(text);
  if (label) {
    const button = Object.assign(document.createElement('button'), {type: 'button', className: 'text-button', textContent: label});
    button.addEventListener('click', () => { button.disabled = true; onPress().finally(() => { button.disabled = false; }); });
    row.append(button);
  }
  return row;
}
async function change(what, extra = {}, done = '') {
  try {
    const result = await postJson('/api/mini/share', {id, what, ...extra});
    share = result.share;
    if (share) drawShare();
    if (done) toast(done);
    return result;
  } catch (error) { toast(error.message); return null; }
}
function drawShare() {
  const own = share.own;
  $('share-note').textContent = own
    ? `초대한 가족이 수락하면 같은 내용을 함께 보고 고쳐요. 앱을 고치거나 지우는 것은 나만 할 수 있어요.${sources?.asked?.some(one => one.allowed) ? ' 내 일정과 길은 나에게만 보이지만, 앱에 이미 적힌 내용은 모두 보여요.' : ''}`
    : `${share.owner}님이 만든 앱이에요. 같은 내용을 함께 보고 고쳐요.`;
  const rows = own
    ? share.members.map(one => personRow(one.name, one.status === 'invited' ? '수락을 기다리는 중' : '같이 쓰는 중', one.status === 'invited' ? '초대 취소' : '빼기', async () => {
      if (one.status === 'invited') { await change('remove', {person: one.id}, '초대를 취소했어요.'); return; }
      const answer = await ask({title: `${one.name}님을 뺄까요?`, text: `${one.name}님에게서 이 앱이 없어져요. 그동안 적은 내용은 앱에 그대로 남고, 다시 초대할 수 있어요.`, yes: '빼기', copy: '지금까지의 내용이 담긴 사본을 주기'});
      if (answer) await change('remove', {person: one.id, copy: answer.copy}, `${one.name}님을 뺐어요.`);
    }))
    : share.people.map((one, i) => personRow(one.id === share.me ? `${one.name} (나)` : one.name, i === 0 ? '만든 사람' : '', '', null));
  $('share-people').replaceChildren(...rows);
  $('share-people').hidden = !rows.length;
  $('share-more').hidden = !own;
  if (own) {
    $('share-others').replaceChildren(...share.others.map(one => personRow(one.name, '', '초대', () => change('invite', {person: one.id}, `${one.name}님에게 초대를 보냈어요.`))));
    if (!share.others.length) $('share-others').replaceChildren(personRow(share.members.length ? '모두 초대했어요' : '초대할 수 있는 가족이 없어요', '하루를 쓸 수 있는 계정만 초대할 수 있어요.', '', null));
    $('share-copy').checked = share.copyOk;
  }
  $('share-end').hidden = own && !share.members.length;
  $('share-end').textContent = own ? '같이 쓰기 끝내기' : '이 앱에서 나가기';
}
$('menu-share').addEventListener('click', () => { menu.close(); drawShare(); $('share-sheet').showModal(); });
$('share-copy').addEventListener('change', event => change('copy', {yes: event.target.checked}));
$('share-end').addEventListener('click', async () => {
  if (share.own) {
    const answer = await ask({title: '같이 쓰기를 끝낼까요?', text: '모두에게서 이 앱이 없어지고 나만 쓰게 돼요. 그동안 적은 내용은 앱에 그대로 남아요.', yes: '끝내기', copy: withOthers() ? '지금까지의 내용이 담긴 사본을 주기' : ''});
    if (answer) await change('end', {copy: answer.copy === true}, '같이 쓰기를 끝냈어요.');
    return;
  }
  const answer = await ask({title: '이 앱에서 나갈까요?', text: `더는 이 앱을 볼 수 없어요. 내가 적은 내용은 앱에 남아요.${share.copyOk ? '' : ` 사본이 필요하면 ${share.owner}님에게 부탁해 주세요.`}`, yes: '나가기', copy: share.copyOk ? '지금까지의 내용을 사본으로 가져가기' : ''});
  if (!answer) return;
  await open?.saved();
  const result = await change('leave', {copy: answer.copy === true});
  if (result) location.replace(result.copy ? `/hunbis/mini/?${new URLSearchParams({app: result.copy})}` : '/hunbis/?panel');
});

$('menu-delete').addEventListener('click', async () => {
  if (!await ask({title: `'${app.name}' 앱을 지울까요?`, text: `화면과 적어 둔 내용이 모두 사라지고 되돌릴 수 없어요.${withOthers() ? ` 같이 쓰는 ${withOthers()}명에게서도 없어져요.` : ''}`, yes: '지우기'})) return;
  try {
    await postJson('/api/mini/delete', {id});
    open?.close();
    location.replace('/hunbis/?panel');
  } catch (error) { toast(error.message); }
});
if (id) start(); else location.replace('/hunbis/?panel');
