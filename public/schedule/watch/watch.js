// 예약 › 모니터링 화면: 하루에게 맡긴 모니터링을 보고, 켜고 끄고, 지웁니다. 거는 것과 고치는 것은 하루에게 말로(하루 도구 schedule_watch_*).
import {getJson, postJson} from '/api.js';
import {svg, toast} from '/shell.js';

const $ = id => document.getElementById(id);
const TRASH = '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5"/>';
let pending = null; // 지우려고 고른 모니터링

// 얼마 전인지 (마지막 확인)
function ago(at) {
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}시간 전` : `${Math.round(hours / 24)}일 전`;
}

function row(item, paused) {
  const line = document.createElement('div');
  line.className = 'row schedule-row' + (item.enabled ? '' : ' off');
  const text = document.createElement('span');
  text.className = 'row-text';
  const title = document.createElement('strong');
  title.textContent = item.name;
  const task = document.createElement('small');
  task.className = 'watch-task';
  task.textContent = item.task;
  const when = document.createElement('small');
  const state = !item.enabled ? item.stateText || '꺼 둠' : paused ? '멈춤' : `다음 ${item.next}`;
  when.textContent = `${item.lookText} · ${item.every} · ${item.until ? `${item.until}까지` : '끌 때까지'} · ${state}`;
  text.append(title, task, when);
  if (item.lastAt) {
    const last = document.createElement('small');
    last.className = 'watch-last';
    last.textContent = `${ago(item.lastAt)} 확인: ${item.last}`;
    text.append(last);
  }
  line.append(text);
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.className = 'switch';
  toggle.checked = item.enabled;
  toggle.setAttribute('aria-label', `${item.name} 켜기`);
  toggle.onchange = async () => {
    toggle.disabled = true;
    try {
      await postJson('/api/schedule/watch/toggle', {id: item.id, enabled: toggle.checked});
    } catch (error) {
      toast(error.message);
    }
    load();
  };
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'icon-button small';
  remove.setAttribute('aria-label', `${item.name} 지우기`);
  remove.innerHTML = svg(TRASH);
  remove.onclick = () => {
    pending = item;
    $('delete-text').textContent = `“${item.name}” 모니터링을 지울까요?`;
    $('delete-sheet').showModal();
  };
  line.append(toggle, remove);
  return line;
}

async function load() {
  try {
    const {allowed, items, limits, paused} = await getJson('/api/schedule/watch/list');
    $('blocked').hidden = allowed;
    $('head').hidden = !allowed;
    $('count').textContent = `${items.length}/${limits.count}`;
    $('list').replaceChildren(...items.map(item => row(item, paused === true)));
    $('list').hidden = !items.length;
    $('empty').hidden = !allowed || items.length > 0;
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
    await postJson('/api/schedule/watch/delete', {id: pending.id});
    toast('모니터링을 지웠어요.');
  } catch (error) {
    toast(error.message);
  }
  pending = null;
  load();
};

document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
load();
