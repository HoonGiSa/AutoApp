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

// 앱으로 돌아오면 다시 받음 (그사이 울려서 끝난 예약 반영)
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
load();
