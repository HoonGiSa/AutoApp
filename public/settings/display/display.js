// 설정 › 화면: 테마, 바탕 분위기(시간대·날씨, 끄면 고정할 톤), 움직이는 효과(날씨·계절, 기간, 종류).
import {readSettings, saveSettings, SEASON_DEFAULTS} from '/settings.js';
import {toast} from '/shell.js';
import {refreshMoodWeather} from '/weather/weather-data.js';

const $ = id => document.getElementById(id);
const settings = readSettings();

// ── 테마 ──
for (const radio of document.querySelectorAll('input[name="theme"]')) {
  radio.checked = radio.value === settings.theme;
  radio.onchange = () => {
    const next = saveSettings({theme: radio.value});
    window.HaruTheme?.apply(next.theme);
  };
}

// ── 바탕 분위기 ──
// 켜면 시간대·날씨를 따라 바뀌고, 끄면 아래에서 고른 톤으로 고정합니다.
// 움직이는 효과는 분위기를 켰을 때만 나오므로, 끄면 효과 설정 전체를 숨깁니다.
function showToneRow() {
  const on = $('mood').checked;
  $('tone-row').hidden = on;
  $('mood-off-note').hidden = on;
  $('effects-section').hidden = !on;
  $('effect-options').hidden = !on || !$('effects').checked;
  markCurrentEffects();
}
$('mood').checked = settings.mood;
$('effects').checked = settings.effects;
$('mood').onchange = () => {
  saveSettings({mood: $('mood').checked});
  showToneRow();
  window.HaruTheme?.apply();
};

// ── 움직이는 효과 ──
$('effects').onchange = () => {
  saveSettings({effects: $('effects').checked});
  window.HaruTheme?.apply();
  showToneRow();
};

// 계절 효과 기간: 날짜 입력은 올해 날짜로 보여주고, 저장은 월-일(MM-DD)만 합니다.
// '기본값 사용'을 체크하면 기본 기간으로 되돌리고 날짜 칸을 막습니다. 체크를 풀면 다시 고칠 수 있습니다.
const year = new Date().getFullYear();
const SEASON_NAMES = Object.keys(SEASON_DEFAULTS);
function showSeasons() {
  const {seasonsDefault, seasons} = readSettings();
  $('season-default').checked = seasonsDefault;
  $('season-dates').classList.toggle('disabled', seasonsDefault);
  for (const season of SEASON_NAMES) {
    for (const end of ['from', 'to']) {
      const input = $(`${season}-${end}`);
      input.value = `${year}-${seasons[season][end]}`;
      input.disabled = seasonsDefault;
    }
  }
}
$('season-default').onchange = () => {
  saveSettings({seasonsDefault: $('season-default').checked});
  window.HaruTheme?.apply();
  showSeasons();
  markCurrentEffects();
  if ($('season-default').checked) toast('계절 효과 기간을 기본값으로 되돌렸어요.');
};
showSeasons();

for (const season of SEASON_NAMES) {
  for (const end of ['from', 'to']) {
    const input = $(`${season}-${end}`);
    input.onchange = () => {
      if (!input.value) return;
      const range = {...readSettings().seasons[season], [end]: input.value.slice(5)};
      try {
        saveSettings({seasons: {[season]: range}});
        window.HaruTheme?.apply();
        markCurrentEffects();
        toast(`${season === 'blossom' ? '벚꽃' : '단풍'} 기간을 ${range.from.replace('-', '/')}~${range.to.replace('-', '/')}로 바꿨어요.`);
      } catch (error) {
        toast(error.message);
      }
    };
  }
}

// 지금 나오는 효과 줄에 '지금' 표시 (theme.js가 <html>에 적어 둔 data-fx·data-season·data-windy를 봅니다)
function markCurrentEffects() {
  const root = document.documentElement;
  const now = new Set([root.dataset.fx, root.dataset.season, root.dataset.windy === '1' ? 'windy' : ''].filter(Boolean));
  for (const row of $('effect-list').querySelectorAll('.row[data-fx]')) {
    row.classList.toggle('current', now.has(row.dataset.fx));
  }
}

showToneRow();

for (const radio of document.querySelectorAll('input[name="tone"]')) {
  radio.checked = radio.value === settings.tone;
  radio.onchange = () => {
    saveSettings({tone: radio.value});
    window.HaruTheme?.apply();
  };
}

// ── 분위기 설명 시트 (? 버튼) ──
// 지금 적용 중인 시간대·날씨(끈 경우 고른 톤) 줄에 '지금' 표시를 붙입니다.
function markCurrentTone() {
  const root = document.documentElement;
  const {mood, tone} = readSettings();
  const current = new Set(mood ? [root.dataset.time, root.dataset.weather || ''] : [tone]);
  for (const row of $('mood-sheet').querySelectorAll('.row[data-slot]')) {
    row.classList.toggle('current', current.has(row.dataset.slot));
  }
}

// 분위기를 켰는데 최근 날씨가 없으면(날씨 화면·위젯을 3시간 넘게 안 열었으면) 마지막으로 본 지역의 날씨를 받아 표시합니다.
async function ensureWeather() {
  const status = $('weather-status');
  status.hidden = true;
  if (!readSettings().mood || document.documentElement.dataset.weather) return;
  status.hidden = false;
  status.textContent = '지금 날씨를 확인하고 있어요…';
  try {
    const weather = await refreshMoodWeather();
    status.textContent = `${weather.place ? weather.place + ' · ' : ''}방금 받은 날씨예요.`;
  } catch {
    status.textContent = '날씨를 받지 못해 지금은 시간대 색만 쓰고 있어요.';
  }
  markCurrentTone();
  markCurrentEffects();
}

$('mood-help').addEventListener('click', event => {
  event.preventDefault(); // 버튼이 스위치 줄(label) 안에 있어서, 눌러도 스위치가 바뀌지 않게 합니다.
  event.stopPropagation();
  markCurrentTone();
  $('mood-sheet').showModal();
  ensureWeather();
});
$('mood-sheet-close').onclick = () => $('mood-sheet').close();
// 시트 바깥을 누르거나 위쪽을 아래로 끌어내려도 닫힙니다 (shell.js가 모든 시트에 적용).
