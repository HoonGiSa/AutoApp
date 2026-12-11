// 예약 화면: 하루에게 말로 걸어 둔 때 맞춤 알림을 보고, 끄고, 지웁니다 (만들기는 하루에게 말로).
import {getJson, postJson} from '/api.js';
import {svg, toast} from '/shell.js';

const $ = id => document.getElementById(id);
const TRASH = '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5"/>';
let pending = null; // 지우려고 고른 예약

function row(item) {
  const line = document.createElement(item.done ? 'div' : 'label');
  line.className = 'row schedule-row' + (item.done || !item.enabled ? ' off' : '');
  const text = document.createElement('span');
  text.className = 'row-text';
  const title = document.createElement('strong');
  title.textContent = item.text;
  const when = document.createElement('small');
  when.textContent = item.done ? '끝난 예약' : !item.enabled ? `${item.repeat || item.when} · 꺼 둠` : item.repeat ? `${item.repeat} · 다음 ${item.when}` : item.when;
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
  remove.onclick = event => {
    event.preventDefault();
    pending = item;
    $('delete-text').textContent = `“${item.text}” 예약을 지울까요?`;
    $('delete-sheet').showModal();
  };
  line.append(remove);
  return line;
}

async function load() {
  try {
    const {items} = await getJson('/api/schedule/list');
    const open = items.filter(item => !item.done);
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

// ── 새 예약 (화면에서 직접 만들기. 시각 계산·검사는 서버가 함) ──
const WEEKDAYS = '일월화수목금토';
const pad = n => String(n).padStart(2, '0');
const dateText = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeText = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
let days = [];

function setWhen(minutesAfter) {
  const d = new Date(Date.now() + minutesAfter * 60000 + 59999); // 초는 올림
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

$('new-schedule').onclick = () => {
  $('new-form').reset();
  days = [];
  $('new-error').hidden = true;
  setWhen(60);
  renderRepeat();
  $('new-sheet').showModal();
};
$('new-repeat').onchange = renderRepeat;
$('new-cancel').onclick = () => $('new-sheet').close();
for (const button of document.querySelectorAll('.quick-times button')) button.onclick = () => setWhen(Number(button.dataset.after));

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
    const made = await postJson('/api/schedule/create', input);
    $('new-sheet').close();
    toast(`${made.repeat || made.when}에 알려 드릴게요`);
    load();
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  }
};

// 앱으로 돌아오면 다시 받음 (그사이 울려서 끝난 예약 반영)
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
load();
