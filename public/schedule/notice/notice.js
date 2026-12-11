// 예약 › 알림 화면: 때 맞춤 알림을 보고, 만들고, 고치고, 끄고, 지웁니다 (하루에게 글이나 음성으로 부탁해도 같은 목록에 걸림). 브리핑은 /schedule/briefing/.
import {getJson, postJson} from '/api.js';
import {svg, toast} from '/shell.js';

const $ = id => document.getElementById(id);
const TRASH = '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5"/>';
const WEEKDAYS = '일월화수목금토';
let pending = null; // 지우려고 고른 예약
let editing = null; // 고치는 중인 예약 (없으면 새 예약)
let days = []; // 매주 반복의 요일 (0 = 일)

function row(item) {
  const line = document.createElement('div');
  line.className = 'row schedule-row' + (item.done || !item.enabled ? ' off' : '');
  // 글 부분을 누르면 고치기 (끝난 예약은 못 고침)
  const text = document.createElement(item.done ? 'span' : 'button');
  text.className = 'row-text schedule-open';
  if (!item.done) {
    text.type = 'button';
    text.setAttribute('aria-label', `${item.text} 고치기`);
    text.onclick = () => openSheet(item);
  }
  const title = document.createElement('strong');
  title.textContent = item.text;
  const when = document.createElement('small');
  when.textContent = item.done ? '끝난 알림' : !item.enabled ? `${item.repeat || item.when} · 꺼 둠` : item.repeat ? `${item.repeat} · 다음 ${item.when}` : item.when;
  text.append(title, when);
  line.append(text);
  if (!item.done) {
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.className = 'switch';
    toggle.checked = item.enabled;
    toggle.setAttribute('aria-label', `${item.text} 켜기`);
    toggle.onchange = async () => {
      toggle.disabled = true;
      try {
        await postJson('/api/schedule/toggle', {id: item.id, enabled: toggle.checked});
      } catch (error) {
        toast(error.message);
      }
      load();
    };
    line.append(toggle);
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'icon-button small';
  remove.setAttribute('aria-label', `${item.text} 지우기`);
  remove.innerHTML = svg(TRASH);
  remove.onclick = () => {
    pending = item;
    $('delete-text').textContent = `“${item.text}” 알림을 지울까요?`;
    $('delete-sheet').showModal();
  };
  line.append(remove);
  return line;
}

async function load() {
  try {
    const {items, limit} = await getJson('/api/schedule/list');
    const open = items.filter(item => !item.done);
    $('count').textContent = `${open.length}/${limit}`;
    const done = items.filter(item => item.done);
    $('list').replaceChildren(...open.map(row));
    $('done').replaceChildren(...done.map(row));
    $('list').hidden = !open.length;
    $('done').hidden = $('done-label').hidden = !done.length;
    $('empty').hidden = open.length > 0;
    $('note').hidden = !items.length;
  } catch (error) {
    toast(error.message);
  }
}

$('delete-cancel').onclick = () => $('delete-sheet').close();
$('delete-confirm').onclick = async () => {
  $('delete-sheet').close();
  if (!pending) return;
  try {
    await postJson('/api/schedule/delete', {id: pending.id});
  } catch (error) {
    toast(error.message);
  }
  pending = null;
  load();
};

// ── 새 예약·고치기 시트 (시각 계산·검사는 서버가 함) ──
const pad = n => String(n).padStart(2, '0');
const dateText = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeText = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function setWhen(at) {
  const d = new Date(at);
  $('new-date').value = dateText(d);
  $('new-time').value = timeText(d);
}

function renderRepeat() {
  const repeat = $('new-repeat').value;
  $('new-days-row').hidden = repeat !== 'weekly';
  // 매일·평일·매주는 날짜가 필요 없음. 매월은 그 날짜의 '일'마다
  $('new-date-row').hidden = ['daily', 'weekdays', 'weekly'].includes(repeat);
  $('new-date-label').textContent = repeat === 'monthly' ? '시작 날짜' : '날짜';
  for (const button of document.querySelectorAll('.quick-times button')) button.disabled = repeat !== 'none';
  if (repeat !== 'weekly') return;
  if (!days.length) days = [new Date().getDay()];
  $('new-days').replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map(wd => {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'day-pick';
    toggle.textContent = WEEKDAYS[wd];
    toggle.setAttribute('aria-pressed', String(days.includes(wd)));
    toggle.onclick = () => {
      days = days.includes(wd) ? days.filter(d => d !== wd) : [...days, wd];
      if (!days.length) days = [wd];
      renderRepeat();
    };
    return toggle;
  }));
}

// 저장된 반복 규칙 → 시트의 반복 고르기 값
function repeatChoice(rule) {
  if (!rule) return 'none';
  if (rule.freq !== 'weekly') return rule.freq;
  return [...rule.days].sort().join() === '1,2,3,4,5' ? 'weekdays' : 'weekly';
}

// item이 있으면 고치기, 없으면 새 예약
function openSheet(item = null) {
  editing = item;
  $('new-form').reset();
  $('new-error').hidden = true;
  $('new-title').textContent = item ? '알림 고치기' : '새 알림';
  $('new-submit').textContent = item ? '저장' : '알림 걸기';
  days = item?.rule?.freq === 'weekly' ? [...item.rule.days] : [];
  if (item) {
    $('new-text').value = item.text;
    $('new-repeat').value = repeatChoice(item.rule);
    setWhen(item.at);
  } else {
    setWhen(Date.now() + 60 * 60000 + 59999); // 1시간 뒤 (초는 올림)
  }
  renderRepeat();
  $('new-sheet').showModal();
}

$('new-schedule').onclick = () => openSheet();
$('new-repeat').onchange = renderRepeat;
$('new-cancel').onclick = () => $('new-sheet').close();
for (const button of document.querySelectorAll('.quick-times button')) {
  button.onclick = () => setWhen(Date.now() + Number(button.dataset.after) * 60000 + 59999);
}

$('new-form').onsubmit = async event => {
  event.preventDefault();
  const repeat = $('new-repeat').value;
  const input = {text: $('new-text').value, time: $('new-time').value, repeat};
  if (!$('new-date-row').hidden && $('new-date').value) input.date = $('new-date').value;
  if (repeat === 'weekly') input.days = days.map(wd => WEEKDAYS[wd]);
  const error = $('new-error');
  error.hidden = true;
  if (!input.text.trim()) { error.textContent = '무엇을 알려 드릴지 적어 주세요.'; error.hidden = false; return; }
  if (!input.time) { error.textContent = '시각을 골라 주세요.'; error.hidden = false; return; }
  try {
    const saved = editing
      ? await postJson('/api/schedule/update', {id: editing.id, ...input})
      : await postJson('/api/schedule/create', input);
    $('new-sheet').close();
    toast(`${saved.repeat || saved.when}에 알려 드릴게요`);
    load();
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  }
};

// 앱으로 돌아오면 다시 받음 (그사이 울려서 끝난 예약 반영)
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
load();
