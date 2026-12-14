// 예약 › 먼저 챙기기 화면: 켜고 끄기, 살펴볼 시각(하루 두 번까지), 지금 한 번 살펴보기. 하루에게 말로 켜도 같은 값(하루 도구 schedule_nudge).
import {getJson, postJson} from '/api.js';
import {toast} from '/shell.js';

const $ = id => document.getElementById(id);

function show(state) {
  $('blocked').hidden = state.allowed;
  $('body').hidden = !state.allowed;
  $('on').checked = state.on;
  $('on-note').textContent = state.paused && state.on ? '예약을 전부 멈춰 둬서 지금은 쉬어요' : state.on ? `매일 ${state.times.join(' · ')}에 살펴봐요` : '꺼져 있어요';
  $('time-1').value = state.times[0] || '';
  $('time-2').value = state.times[1] || '';
}

async function save(change) {
  try {
    show(await postJson('/api/schedule/nudge', change));
  } catch (error) {
    toast(error.message);
    load();
  }
}
const times = () => [$('time-1').value, $('time-2').value].filter(Boolean);

$('on').addEventListener('change', async event => {
  await save({on: event.target.checked, ...(times().length ? {times: times()} : {})});
  toast(event.target.checked ? '먼저 챙기기를 켰어요.' : '먼저 챙기기를 껐어요.');
});
for (const id of ['time-1', 'time-2']) {
  $(id).addEventListener('change', () => {
    if (!times().length) { toast('살펴볼 시각을 하나는 정해 주세요.'); load(); return; }
    save({times: times()});
  });
}
$('try').addEventListener('click', async () => {
  $('try').disabled = true;
  $('try').textContent = '살펴보는 중…';
  try {
    const {posted} = await postJson('/api/schedule/nudge/try', {});
    toast(posted ? '하루 비서 대화에 올렸어요.' : '지금은 알릴 것이 없었어요.');
  } catch (error) {
    toast(error.message);
  }
  $('try').disabled = false;
  $('try').textContent = '지금 한 번 살펴보기';
});

async function load() {
  try {
    show(await getJson('/api/schedule/nudge'));
  } catch (error) {
    toast(error.message);
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
load();
