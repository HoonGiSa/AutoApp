// 예약 메인 화면: 알림·브리핑·감시로 들어가는 줄(걸어 둔 수/최대 수) + 다가올 예약 몇 개(가까운 순). 만들고 고치는 일은 각 화면(/schedule/notice/, /schedule/briefing/)에서.
import {getJson, postJson} from '/api.js';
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
    const [notices, briefings, watches, nudge] = await Promise.all([getJson('/api/schedule/list'), getJson('/api/schedule/briefing/list'), getJson('/api/schedule/watch/list'), getJson('/api/schedule/nudge')]);
    $('nudge-value').textContent = !nudge.allowed ? '' : nudge.on ? nudge.times.join(' · ') : '꺼짐';
    const open = notices.items.filter(item => !item.done);
    showPause(notices.paused === true);
    $('notice-count').textContent = `${open.length}/${notices.limit}`;
    $('briefing-count').textContent = briefings.allowed ? `시간대 ${briefings.slots.length}/${briefings.limits.slots} · 한 번 ${briefings.once.length}/${briefings.limits.once}` : '';
    $('briefing-note').textContent = briefings.allowed ? '정한 때에 하루가 알려줘요' : '하루를 쓰는 계정만 쓸 수 있어요';
    $('watch-count').textContent = watches.allowed ? `${watches.items.length}/${watches.limits.count}` : '';
    $('watch-note').textContent = watches.allowed ? '알릴 일이 생기면 하루가 알려줘요' : '하루를 쓰는 계정만 쓸 수 있어요';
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

// 전부 멈춤: 알림·브리핑을 한 번에 멈춤 (계정에 저장 — 모든 기기 같음). 멈춘 동안 지난 한 번짜리는 울리지 않고 지나감
function showPause(paused) {
  $('pause').checked = paused;
  $('pause-note').textContent = paused ? '멈춰 있어요. 지금은 아무것도 울리지 않고 감시·먼저 챙기기도 쉬어요 (그동안 지난 한 번짜리는 지나가요)' : '켜 두면 예약이 모두 쉬어요';
  $('next-label').textContent = paused ? '다가올 예약 (멈춤)' : '다가올 예약';
}
$('pause').addEventListener('change', async event => {
  const want = event.target.checked;
  try {
    showPause((await postJson('/api/schedule/pause', {paused: want})).paused);
    toast(want ? '예약을 전부 멈췄어요.' : '예약을 다시 켰어요.');
  } catch (error) {
    showPause(!want);
    toast(error.message);
  }
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
load();
