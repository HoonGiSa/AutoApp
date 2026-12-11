// 예약 메인 화면: 알림과 브리핑으로 들어가는 두 줄(걸어 둔 수/최대 수) + 다가올 예약 몇 개(가까운 순). 만들고 고치는 일은 각 화면(/schedule/notice/, /schedule/briefing/)에서.
import {getJson} from '/api.js';
import {toast} from '/shell.js';

const $ = id => document.getElementById(id);
const NEXT_MAX = 4;

function nextRow(item) {
  const link = document.createElement('a');
  link.className = 'row row-link';
  link.href = item.href;
  const text = document.createElement('span');
  text.className = 'row-text';
  const title = document.createElement('strong');
  title.textContent = item.title;
  const when = document.createElement('small');
  when.textContent = `${item.kind} · ${item.when}`;
  text.append(title, when);
  link.append(text);
  return link;
}

async function load() {
  try {
    const [notices, briefings] = await Promise.all([getJson('/api/schedule/list'), getJson('/api/schedule/briefing/list')]);
    const open = notices.items.filter(item => !item.done);
    $('notice-count').textContent = `${open.length}/${notices.limit}`;
    $('briefing-count').textContent = briefings.allowed ? `시간대 ${briefings.slots.length}/${briefings.limits.slots} · 한 번 ${briefings.once.length}/${briefings.limits.once}` : '';
    $('briefing-note').textContent = briefings.allowed ? '정한 때에 하루가 알려줘요' : '하루를 쓰는 계정만 쓸 수 있어요';
    const next = [
      ...open.filter(item => item.enabled).map(item => ({at: item.at, title: item.text, kind: '알림', when: item.when, href: '/schedule/notice/'})),
      ...[...briefings.slots, ...briefings.once].filter(item => item.enabled).map(item => ({at: item.at, title: item.name, kind: '브리핑', when: item.when, href: '/schedule/briefing/'})),
    ].sort((a, b) => a.at - b.at).slice(0, NEXT_MAX);
    $('next').replaceChildren(...next.map(nextRow));
    $('next').hidden = $('next-label').hidden = !next.length;
  } catch (error) {
    toast(error.message);
  }
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
load();
