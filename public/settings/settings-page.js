// 설정 화면: 테마와 알림. 로그인은 서버(미니PC) 이전 후 추가합니다.
import {readSettings, saveSettings} from '/settings.js';
import {toast} from '/shell.js';

const $ = id => document.getElementById(id);
const supported = 'Notification' in window;

// ── 테마 ──
const settings = readSettings();
for (const radio of document.querySelectorAll('input[name="theme"]')) {
  radio.checked = radio.value === settings.theme;
  radio.onchange = () => {
    const next = saveSettings({theme: radio.value});
    window.HaruTheme?.apply(next.theme);
  };
}

// ── 바탕 분위기 (시간대·날씨) ──
// 켜면 시간대·날씨를 따라 바뀌고, 끄면 아래에서 고른 톤으로 고정합니다.
// 날씨 효과는 분위기를 켰을 때만 동작하므로, 끄면 효과 설정도 숨깁니다.
function showToneRow() {
  $('tone-row').hidden = $('mood').checked;
  $('effects-row').hidden = !$('mood').checked;
  $('season-row').hidden = !$('mood').checked || !$('effects').checked;
}
$('mood').checked = settings.mood;
$('effects').checked = settings.effects;
showToneRow();
$('mood').onchange = () => {
  saveSettings({mood: $('mood').checked});
  showToneRow();
  window.HaruTheme?.apply();
};
$('effects').onchange = () => {
  saveSettings({effects: $('effects').checked});
  showToneRow();
  window.HaruTheme?.apply();
};

// 계절 효과 기간: 날짜 입력은 올해 날짜로 보여주고, 저장은 월-일(MM-DD)만 합니다.
const year = new Date().getFullYear();
for (const season of ['blossom', 'leaves']) {
  for (const end of ['from', 'to']) {
    const input = $(`${season}-${end}`);
    input.value = `${year}-${settings.seasons[season][end]}`;
    input.onchange = () => {
      if (!input.value) return;
      const range = {...readSettings().seasons[season], [end]: input.value.slice(5)};
      try {
        saveSettings({seasons: {[season]: range}});
        window.HaruTheme?.apply();
        toast(`${season === 'blossom' ? '벚꽃' : '단풍'} 기간을 ${range.from.replace('-', '/')}~${range.to.replace('-', '/')}로 바꿨어요.`);
      } catch (error) {
        toast(error.message);
      }
    };
  }
}

for (const radio of document.querySelectorAll('input[name="tone"]')) {
  radio.checked = radio.value === settings.tone;
  radio.onchange = () => {
    saveSettings({tone: radio.value});
    window.HaruTheme?.apply();
  };
}

// ── 알림 ──
// 브라우저 권한과 사용자의 켜기/끄기를 함께 봅니다. 권한이 없으면 켜도 알림이 오지 않습니다.
function showNotificationState() {
  const {notifications} = readSettings();
  const permission = supported ? Notification.permission : 'unsupported';
  $('notifications').checked = notifications && permission === 'granted';
  $('notify-test').hidden = !$('notifications').checked;
  $('notify-state').textContent = permission === 'unsupported'
    ? '이 브라우저는 알림을 지원하지 않아요'
    : permission === 'denied'
      ? '브라우저 설정에서 알림이 차단돼 있어요'
      : $('notifications').checked ? '알림을 받고 있어요' : '이 기기에서 하루 알림을 받아요';
}

$('notifications').onchange = async () => {
  if (!$('notifications').checked) {
    saveSettings({notifications: false});
    return showNotificationState();
  }
  if (!supported) {
    toast('이 브라우저는 알림을 지원하지 않아요.');
    return showNotificationState();
  }
  const permission = await Notification.requestPermission();
  saveSettings({notifications: permission === 'granted'});
  if (permission !== 'granted') toast('알림이 허용되지 않았어요.');
  showNotificationState();
};

$('notify-test').onclick = () => {
  try {
    new Notification('하루', {body: '알림이 잘 도착했어요.'});
  } catch {
    toast('이 환경에서는 테스트 알림을 보낼 수 없어요.');
  }
};

showNotificationState();

// ── 분위기 설명 시트 (? 버튼) ──
// 지금 적용 중인 시간대·날씨(끈 경우 기본 톤) 줄에 '지금' 표시를 붙입니다.
function markCurrentTone() {
  const root = document.documentElement;
  const on = readSettings().mood;
  // 끈 경우: 고른 톤 줄 (기본 톤이면 "고른 톤으로 고정" 줄)
  const current = new Set(on ? [root.dataset.time, root.dataset.weather || ''] : [readSettings().tone]);
  for (const row of $('mood-sheet').querySelectorAll('.row[data-slot]')) {
    row.classList.toggle('current', current.has(row.dataset.slot));
  }
  // 지금 나오는 효과 줄에도 '지금' 표시
  const effects = new Set([root.dataset.fx, root.dataset.season, root.dataset.windy === '1' ? 'windy' : ''].filter(Boolean));
  for (const row of $('mood-sheet').querySelectorAll('.row[data-fx]')) {
    row.classList.toggle('current', effects.has(row.dataset.fx));
  }
}

$('mood-help').addEventListener('click', event => {
  event.preventDefault(); // 버튼이 스위치 줄(label) 안에 있어서, 눌러도 스위치가 바뀌지 않게 합니다.
  event.stopPropagation();
  markCurrentTone();
  $('mood-sheet').showModal();
});
$('mood-sheet-close').onclick = () => $('mood-sheet').close();
// 시트 바깥(어두운 배경)을 눌러도 닫습니다.
$('mood-sheet').addEventListener('click', event => {
  if (event.target !== $('mood-sheet')) return;
  const box = $('mood-sheet').getBoundingClientRect();
  const outside = event.clientY < box.top || event.clientY > box.bottom || event.clientX < box.left || event.clientX > box.right;
  if (outside) $('mood-sheet').close();
});
