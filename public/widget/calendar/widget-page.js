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

export // 한 주에서 보일 줄 고르기: 칸 높이에 fit줄이 들어갈 때, 다 못 넣으면 마지막 줄은 +n (한 줄뿐이면 +n 대신 일정 하나를 보임)
// week: 그 주의 날 7개, bars: 서버가 준 {lanes, hidden} (없으면 날마다의 events로 만듦 — 예전에 받아 둔 자료)
function weekRows(week, bars, fit) {
  const lanes = bars ? bars.lanes : [];
  const hidden = bars ? bars.hidden.slice() : week.map(day => day.more || 0);
  if (!bars) week.forEach((day, from) => (day.events || []).forEach((event, i) => { (lanes[i] = lanes[i] || []).push({from, span: 1, t: event.t, c: event.c, bar: event.bar}); }));
  const over = hidden.some(count => count > 0);
  const keep = lanes.length + (over ? 1 : 0) <= fit ? lanes.length : Math.max(1, fit - 1);
  for (const lane of lanes.slice(keep)) for (const seg of lane) for (let d = seg.from; d < seg.from + seg.span; d++) hidden[d] += 1;
  return {lanes: lanes.slice(0, keep), more: keep < fit && hidden.some(count => count > 0) ? hidden : null};
}

const NUM = 17; // 날짜 줄 높이
const LINE = 13; // 일정 한 줄 높이 (widget-page.css의 줄 높이와 같게)
let shown = null; // 마지막으로 그린 자료 (위젯 크기가 바뀌면 다시 그림)

function draw(data, stale) {
  shown = {data, stale};
  $('w-title').textContent = data.title;
  $('w-year').textContent = String(data.year);
  const state = $('w-state');
  state.textContent = stale ? '연결 안 됨' : '하루';
  state.classList.toggle('bad', Boolean(stale));

  const month = document.createDocumentFragment();
  const head = el('div', 'wdays');
  for (const name of data.weekdays) head.append(el('span', '', name));
  month.append(head);
  // 한 주 높이에 들어가는 일정 줄 수
  const rowHeight = ($('w-month').clientHeight - 14) / data.weeks.length;
  const fit = Math.max(1, Math.floor((rowHeight - NUM) / LINE));
  data.weeks.forEach((week, index) => {
    const row = el('div', 'wweek');
    week.forEach((day, i) => {
      const cell = el('b', `${day.tone || ''}${day.other ? ' other' : ''}${day.today ? ' today' : ''}`.trim());
      cell.append(el('span', '', String(day.n)));
      cell.style.gridColumn = String(i + 1);
      row.append(cell);
    });
    // 일정 줄: 여러 날 일정은 걸친 칸만큼 이어서 (하루 캘린더 화면처럼)
    const rows = weekRows(week, data.bars?.[index], fit);
    rows.lanes.forEach((lane, at) => {
      for (const seg of lane) {
        const chip = el('i', `${seg.bar ? 'bar' : ''}${!seg.bar && week[seg.from].other ? ' other' : ''}`.trim(), seg.t);
        chip.style.setProperty('--c', `var(--cal-${seg.c})`);
        chip.style.gridColumn = `${seg.from + 1} / span ${seg.span}`;
        chip.style.gridRow = String(at + 2);
        row.append(chip);
      }
    });
    (rows.more || []).forEach((count, i) => {
      if (!count) return;
      const more = el('em', '', `+${count}`);
      more.style.gridColumn = String(i + 1);
      more.style.gridRow = String(rows.lanes.length + 2);
      row.append(more);
    });
    month.append(row);
  });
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
  addEventListener('resize', () => { if (shown) draw(shown.data, shown.stale); });
}
