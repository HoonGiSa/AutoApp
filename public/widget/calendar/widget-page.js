// 안드로이드 홈 화면 위젯용 캘린더 화면. 주소 끝의 #t=<위젯 토큰>으로 하루에서 달력을 받아 그립니다 (서버: core/widget.mjs).
// 위젯 앱이 이 화면을 띄워 두므로: 15분마다·다시 보일 때 새로 받고, 서버에 못 닿으면 마지막으로 받은 달력을 보여 줍니다.
const CACHE_KEY = 'haru-widget-calendar-v1';
const REFRESH_MS = 15 * 60 * 1000;
const $ = id => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

// 주소의 # 뒤에서 토큰 읽기 (#t=haru_...)
export function tokenFromHash(hash) {
  const token = new URLSearchParams(String(hash || '').replace(/^#/, '')).get('t') || '';
  return /^haru_[\w-]{20,}$/.test(token) ? token : '';
}

function message(text) {
  $('w-month').replaceChildren(el('p', 'wmsg', text));
  $('w-list').replaceChildren();
}

function draw(data, stale) {
  $('w-title').textContent = data.title;
  $('w-year').textContent = String(data.year);
  const state = $('w-state');
  state.textContent = stale ? '연결 안 됨' : '하루';
  state.classList.toggle('bad', Boolean(stale));

  const month = document.createDocumentFragment();
  const head = el('div', 'wdays');
  for (const name of data.weekdays) head.append(el('span', '', name));
  month.append(head);
  for (const week of data.weeks) {
    const row = el('div', 'wweek');
    for (const day of week) {
      const cell = el('div', `wday${day.tone ? ` ${day.tone}` : ''}${day.other ? ' other' : ''}${day.today ? ' today' : ''}`);
      cell.append(el('b', '', String(day.n)));
      for (const event of day.events) {
        const chip = el('i', event.bar ? 'bar' : '', event.t);
        chip.style.setProperty('--c', `var(--cal-${event.c})`);
        cell.append(chip);
      }
      if (day.more) cell.append(el('em', '', `+${day.more}`));
      row.append(cell);
    }
    month.append(row);
  }
  $('w-month').replaceChildren(month);

  const list = document.createDocumentFragment();
  let lastDay = '';
  if (!data.upcoming.length) list.append(el('p', 'none', '다가오는 일정이 없어요'));
  else if (!data.upcoming[0].today) list.append(el('div', 'day today', '오늘'), el('p', 'none', '남은 일정이 없어요'));
  for (const event of data.upcoming) {
    if (event.day !== lastDay) {
      list.append(el('div', `day${event.today ? ' today' : ''}`, event.day));
      lastDay = event.day;
    }
    const row = el('div', 'ev');
    row.style.setProperty('--c', `var(--cal-${event.color})`);
    row.append(el('small', '', event.time), el('strong', '', event.title));
    list.append(row);
  }
  $('w-list').replaceChildren(list);
}

async function load() {
  const token = tokenFromHash(location.hash);
  if (!token) return message('위젯 주소에 토큰이 없어요. 하루 › 설정 › 홈 화면 위젯에서 주소를 다시 복사해 주세요.');
  try {
    const response = await fetch('/api/widget/calendar', {headers: {Authorization: `Bearer ${token}`}, cache: 'no-store'});
    const data = await response.json();
    if (!response.ok) return message(data.error || '달력을 받지 못했어요.');
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* 저장 못 해도 그림 */ }
    draw(data, false);
  } catch {
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(CACHE_KEY)); } catch { /* 없음 */ }
    if (cached?.weeks) draw(cached, true);
    else message('하루 서버에 닿지 못했어요. 테일스케일을 켜 주세요.');
  }
}

if (typeof document !== 'undefined') {
  load();
  setInterval(load, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
}
