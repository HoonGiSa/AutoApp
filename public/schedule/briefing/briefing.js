// 예약 › 브리핑 화면: 브리핑 받을 시간대를 정하고 그때 알고 싶은 것(부탁)을 담습니다. 한 번만 받는 브리핑도 여기서.
// 규칙·시각 계산은 서버가 합니다(/api/schedule/briefing/...). 하루에게 말로 걸어도 같은 목록에 걸립니다.
import {getJson, postJson} from '/api.js';
import {svg, toast} from '/shell.js';

const $ = id => document.getElementById(id);
const TRASH = '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5"/>';
const CLOSE = '<path d="M6 6l12 12M18 6 6 18"/>';
const WEEKDAYS = '일월화수목금토';
let limits = {slots: 5, once: 5, items: 5};
let counts = {slots: 0, once: 0};
let pending = null; // 지우려고 고른 브리핑
let editing = null; // 고치는 중인 브리핑 (없으면 새로 만들기)
let days = []; // 요일 고르기 (0 = 일)

// ── 부탁 칸들: 하나는 언제나 남기고, 정해진 수까지 더함 ──
function requestEditor(box, addButton, hints) {
  const values = () => [...box.querySelectorAll('input')].map(input => input.value);
  function render(list) {
    const shown = list.length ? list : [''];
    box.replaceChildren(...shown.map((value, index) => {
      const line = document.createElement('div');
      line.className = 'brief-item-row';
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 200;
      input.value = value;
      input.placeholder = hints[Math.min(index, hints.length - 1)];
      input.setAttribute('aria-label', `부탁 ${index + 1}`);
      input.autocomplete = 'off';
      line.append(input);
      if (shown.length > 1) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'icon-button small';
        remove.setAttribute('aria-label', `부탁 ${index + 1} 빼기`);
        remove.innerHTML = svg(CLOSE);
        remove.onclick = () => render(values().filter((_, i) => i !== index));
        line.append(remove);
      }
      return line;
    }));
    addButton.hidden = shown.length >= limits.items;
  }
  addButton.onclick = () => {
    render([...values(), '']);
    box.lastElementChild.querySelector('input').focus();
  };
  return {set: render, get: () => values().map(value => value.trim()).filter(Boolean)};
}
const slotItems = requestEditor($('slot-items'), $('slot-add'), ['예: 오늘 날씨 알려 줘', '예: 오늘 일정 알려 줘', '예: 출근길 교통 알려 줘']);
const onceItems = requestEditor($('once-items'), $('once-add'), ['하루에게 부탁할 것 (예: 퇴근길 교통 알려 줘)', '부탁 하나 더']);

// ── 목록 ──
function row(item) {
  const line = document.createElement('div');
  line.className = 'row schedule-row' + (item.enabled ? '' : ' off');
  const text = document.createElement('button');
  text.type = 'button';
  text.className = 'row-text schedule-open';
  text.setAttribute('aria-label', `${item.name} 고치기`);
  text.onclick = () => (item.once ? openOnce(item) : openSlot(item));
  const title = document.createElement('strong');
  const when = document.createElement('small');
  if (item.once) {
    // 한 번짜리는 부탁이 곧 제목
    title.textContent = item.items[0];
    when.textContent = item.when;
  } else {
    title.textContent = item.name;
    when.textContent = item.enabled ? `${item.repeat} · 다음 ${item.when}` : `${item.repeat} · 꺼 둠`;
  }
  text.append(title, when);
  for (const request of item.once ? item.items.slice(1) : item.items) {
    const more = document.createElement('small');
    more.className = 'brief-item';
    more.textContent = request;
    text.append(more);
  }
  line.append(text);
  if (!item.once) {
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.className = 'switch';
    toggle.checked = item.enabled;
    toggle.setAttribute('aria-label', `${item.name} 켜기`);
    toggle.onchange = async () => {
      toggle.disabled = true;
      try {
        await postJson('/api/schedule/briefing/toggle', {id: item.id, enabled: toggle.checked});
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
  remove.setAttribute('aria-label', `${item.name} 지우기`);
  remove.innerHTML = svg(TRASH);
  remove.onclick = () => {
    pending = item;
    $('delete-text').textContent = item.once ? `“${item.items[0]}” 브리핑을 지울까요?` : `‘${item.name}’ 시간대를 담긴 부탁 ${item.items.length}개와 함께 지울까요?`;
    $('delete-sheet').showModal();
  };
  line.append(remove);
  return line;
}

async function load() {
  try {
    const data = await getJson('/api/schedule/briefing/list');
    $('blocked').hidden = data.allowed;
    $('content').hidden = !data.allowed;
    if (!data.allowed) return;
    limits = data.limits;
    counts = {slots: data.slots.length, once: data.once.length};
    $('slots').replaceChildren(...data.slots.map(row));
    $('slots').hidden = !data.slots.length;
    $('slots-empty').hidden = data.slots.length > 0;
    $('slot-count').textContent = `${data.slots.length}/${limits.slots}`;
    $('once').replaceChildren(...data.once.map(row));
    $('once').hidden = !data.once.length;
    $('once-count').textContent = data.once.length ? `${data.once.length}/${limits.once}` : '';
  } catch (error) {
    toast(error.message);
  }
}

$('delete-cancel').onclick = () => $('delete-sheet').close();
$('delete-confirm').onclick = async () => {
  $('delete-sheet').close();
  if (!pending) return;
  try {
    await postJson('/api/schedule/briefing/delete', {id: pending.id});
  } catch (error) {
    toast(error.message);
  }
  pending = null;
  load();
};

const pad = n => String(n).padStart(2, '0');
const dateText = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeText = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
function fail(id, message) {
  $(id).textContent = message;
  $(id).hidden = false;
}
async function save(input, errorId, sheetId) {
  try {
    const saved = editing
      ? await postJson('/api/schedule/briefing/update', {id: editing.id, ...input})
      : await postJson('/api/schedule/briefing/create', input);
    $(sheetId).close();
    toast(saved.merged ? `같은 때의 ‘${saved.name}’에 부탁을 더했어요` : `${saved.repeat || saved.when}에 하루가 알아봐서 알려 드릴게요`);
    load();
  } catch (failure) {
    fail(errorId, failure.message);
  }
}

// ── 시간대 시트 ──
function renderDays() {
  const weekly = $('slot-repeat').value === 'weekly';
  $('slot-days-row').hidden = !weekly;
  if (!weekly) return;
  if (!days.length) days = [new Date().getDay()];
  $('slot-days').replaceChildren(...[1, 2, 3, 4, 5, 6, 0].map(wd => {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'day-pick';
    toggle.textContent = WEEKDAYS[wd];
    toggle.setAttribute('aria-pressed', String(days.includes(wd)));
    toggle.onclick = () => {
      days = days.includes(wd) ? days.filter(d => d !== wd) : [...days, wd];
      if (!days.length) days = [wd];
      renderDays();
    };
    return toggle;
  }));
}
// 저장된 반복 규칙 → 시트의 반복 고르기 값 (매월처럼 여기서 못 고르는 규칙은 요일 고르기로 보임)
function repeatChoice(rule) {
  if (rule.freq === 'daily') return 'daily';
  return rule.freq === 'weekly' && [...rule.days].sort().join() === '1,2,3,4,5' ? 'weekdays' : 'weekly';
}

function openSlot(item = null) {
  if (!item && counts.slots >= limits.slots) return toast(`시간대는 ${limits.slots}개까지 둘 수 있어요. 있는 시간대에 부탁을 더해 보세요.`);
  editing = item;
  $('slot-form').reset();
  $('slot-error').hidden = true;
  $('slot-title').textContent = item ? '시간대 고치기' : '새 시간대';
  days = item?.rule?.freq === 'weekly' ? [...item.rule.days] : [];
  slotItems.set(item ? item.items : []);
  if (item) {
    $('slot-repeat').value = repeatChoice(item.rule);
    $('slot-time').value = `${pad(Math.floor(item.rule.clock / 60))}:${pad(item.rule.clock % 60)}`;
    $('slot-name').value = item.name;
  } else {
    $('slot-time').value = '07:00';
  }
  renderDays();
  $('slot-sheet').showModal();
}
$('new-slot').onclick = () => openSlot();
$('slot-repeat').onchange = renderDays;
$('slot-cancel').onclick = () => $('slot-sheet').close();
$('slot-form').onsubmit = event => {
  event.preventDefault();
  const repeat = $('slot-repeat').value;
  const input = {items: slotItems.get(), name: $('slot-name').value, time: $('slot-time').value, repeat};
  if (repeat === 'weekly') input.days = days.map(wd => WEEKDAYS[wd]);
  if (editing && input.name.trim() === editing.name) delete input.name; // 이름을 안 건드렸으면 서버가 정함(자동 이름은 시각을 따라감)
  $('slot-error').hidden = true;
  if (!input.time) return fail('slot-error', '시각을 골라 주세요.');
  if (!input.items.length) return fail('slot-error', '이때 알고 싶은 것을 하나 이상 적어 주세요.');
  save(input, 'slot-error', 'slot-sheet');
};

// ── 한 번 브리핑 시트 ──
function setOnceWhen(at) {
  const d = new Date(at);
  $('once-date').value = dateText(d);
  $('once-time').value = timeText(d);
}
function openOnce(item = null) {
  if (!item && counts.once >= limits.once) return toast(`한 번 브리핑은 ${limits.once}개까지 걸어 둘 수 있어요.`);
  editing = item;
  $('once-form').reset();
  $('once-error').hidden = true;
  $('once-title').textContent = item ? '한 번 브리핑 고치기' : '한 번 브리핑';
  $('once-submit').textContent = item ? '저장' : '브리핑 걸기';
  onceItems.set(item ? item.items : []);
  setOnceWhen(item ? item.at : Date.now() + 60 * 60000 + 59999); // 1시간 뒤 (초는 올림)
  $('once-sheet').showModal();
}
$('new-once').onclick = () => openOnce();
$('once-cancel').onclick = () => $('once-sheet').close();
for (const button of document.querySelectorAll('#once-sheet .quick-times button')) {
  button.onclick = () => setOnceWhen(Date.now() + Number(button.dataset.after) * 60000 + 59999);
}
$('once-form').onsubmit = event => {
  event.preventDefault();
  // 이름은 비워 보내 부탁 글로 다시 지음
  const input = {items: onceItems.get(), name: '', time: $('once-time').value, date: $('once-date').value, repeat: 'none'};
  $('once-error').hidden = true;
  if (!input.items.length) return fail('once-error', '하루에게 무엇을 부탁할지 적어 주세요.');
  if (!input.time || !input.date) return fail('once-error', '날짜와 시각을 골라 주세요.');
  save(input, 'once-error', 'once-sheet');
};

// 앱으로 돌아오면 다시 받음 (그사이 울린 브리핑 반영)
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
load();
