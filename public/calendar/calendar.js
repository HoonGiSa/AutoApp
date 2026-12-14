// 캘린더 화면: 월 보기(겹쳐 보기·여러 날 막대·음력·공휴일) + 고른 날 일정, 목록 보기(다가오는 일정·찾기), 왼쪽 캘린더 목록.
// 일정 넣기·고치기와 캘린더 설정 시트는 sheets.js. 서버 API: /api/calendar/... (modules/calendar)
import {getJson, postJson} from '/api.js';
import {morphSwap, sidePanel, slideSwap, toast} from '/shell.js';
import {addMonths, dateOfDay, dayDots, dayLabel, dayOf, dayOfDate, monthGrid, spanDays, timeLines, todayNum, ymOf} from '/calendar/dates.js';
import {createSheets} from '/calendar/sheets.js';

const MAX_LANES = 3; // 한 주 칸에 보이는 일정 줄 수 (넘치면 +n)
const LIST_DAYS = 60;
const LONG_PRESS_MS = 500;

const $ = id => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const params = new URLSearchParams(location.search);
const startDay = params.get('d') && !Number.isNaN(dayOfDate(params.get('d'))) ? dayOfDate(params.get('d')) : todayNum();

const state = {
  view: 'month',
  month: ymOf(startDay),
  selected: startDay,
  compact: false, // 날짜를 누르면 달력을 줄여(일정은 색깔 점) 그날 일정을 넓게 봄. 아래 손잡이로 다시 펼침
  calendars: [],
  invites: [],
  colors: [],
  colorNames: [],
  cache: new Map(), // 'from~to' → {events, days}
  days: {}, // 받은 날마다 {lunar, holiday} (일정 시트의 음력 안내에도 씀)
  listUntil: todayNum() + LIST_DAYS,
  query: '',
};

const calendarOf = id => state.calendars.find(c => c.id === id);
const shownIds = () => new Set(state.calendars.filter(c => !c.hidden).map(c => c.id));
const colorOf = event => event.color || calendarOf(event.calendarId)?.color || 'gray';

// ── 서버에서 받기 ──
async function loadCalendars() {
  const data = await getJson('/api/calendar/calendars');
  Object.assign(state, {calendars: data.calendars, invites: data.invites, colors: data.colors, colorNames: data.colorNames});
}

async function loadRange(from, to) {
  const key = `${from}~${to}`;
  if (!state.cache.has(key)) {
    const promise = getJson(`/api/calendar/events?from=${dateOfDay(from)}&to=${dateOfDay(to)}`);
    promise.then(data => Object.assign(state.days, data.days), () => {});
    state.cache.set(key, promise);
    promise.catch(() => state.cache.delete(key));
  }
  return state.cache.get(key);
}

// 일정을 바꾼 뒤: 받아 둔 것을 버리고 지금 보기를 다시
async function refresh({calendars = false} = {}) {
  state.cache.clear();
  if (calendars) await loadCalendars();
  await render();
}

// ── 머리 ──
function renderTitle() {
  const {y, m} = state.month;
  const title = $('month-title');
  title.replaceChildren(document.createTextNode(`${m}월`), el('small', '', String(y)));
}

// ── 월 보기 ──
async function renderMonth() {
  const {y, m} = state.month;
  const grid = monthGrid(y, m);
  let data;
  try {
    data = await loadRange(grid.start, grid.end);
  } catch (error) {
    $('month').replaceChildren(el('p', 'cal-empty', error.message));
    return;
  }
  if (state.month.y !== y || state.month.m !== m) return; // 그사이 다른 달로 넘김
  const shown = shownIds();
  const events = data.events.filter(e => shown.has(e.calendarId));
  const today = todayNum();
  const box = document.createDocumentFragment();
  const head = el('div', 'weekdays');
  for (const name of '일월화수목금토') head.append(el('span', '', name));
  box.append(head);

  for (let weekStart = grid.start; weekStart <= grid.end; weekStart += 7) {
    const week = el('div', 'week');
    // 날짜 칸 (누르면 그날, 길게 누르면 그날 새 일정)
    for (let i = 0; i < 7; i++) {
      const day = weekStart + i;
      const info = data.days[dateOfDay(day)] || {};
      const cell = el('button', 'day');
      cell.type = 'button';
      cell.dataset.day = String(day);
      cell.style.gridColumn = String(i + 1);
      cell.classList.toggle('sun', i === 0);
      cell.classList.toggle('sat', i === 6);
      cell.classList.toggle('other', day < grid.first || day > grid.last);
      cell.classList.toggle('today', day === today);
      cell.classList.toggle('selected', day === state.selected);
      cell.classList.toggle('holiday', Boolean(info.holiday));
      const top = el('span', 'day-top');
      top.append(el('span', 'num', dateOfDay(day).slice(8).replace(/^0/, '')));
      // 공휴일 이름, 아니면 음력 1일·15일
      const lunarDay = info.lunar?.split('.')[1];
      if (info.holiday) top.append(el('span', 'hname', info.holiday));
      else if (lunarDay === '1' || lunarDay === '15') top.append(el('span', 'lunar', info.lunar));
      cell.append(top);
      // 줄인 달력에서만 보이는 색깔 점
      const dots = el('span', 'dots');
      for (const color of dayDots(events, day, colorOf)) {
        const dot = el('i');
        dot.style.setProperty('--c', `var(--cal-${color})`);
        dots.append(dot);
      }
      cell.append(dots);
      cell.setAttribute('aria-label', `${dayLabel(day)}${info.holiday ? ` ${info.holiday}` : ''}`);
      week.append(cell);
    }
    // 일정 줄 배치: 여러 날·종일 막대를 먼저, 긴 것부터 빈 줄에
    const segments = [];
    for (const event of events) {
      const [first, last] = spanDays(event);
      if (last < weekStart || first > weekStart + 6) continue;
      const from = Math.max(first, weekStart);
      const to = Math.min(last, weekStart + 6);
      segments.push({event, from, to, bar: event.allDay || last > first});
    }
    segments.sort((a, b) => a.from - b.from || Number(b.bar) - Number(a.bar) || (b.to - b.from) - (a.to - a.from) || a.event.start - b.event.start);
    const lanes = [];
    const hiddenCount = new Array(7).fill(0);
    for (const segment of segments) {
      let lane = lanes.findIndex(used => !used.some(d => d >= segment.from && d <= segment.to));
      if (lane === -1) lane = lanes.length < MAX_LANES ? lanes.push([]) - 1 : -1;
      if (lane === -1) {
        for (let d = segment.from; d <= segment.to; d++) hiddenCount[d - weekStart] += 1;
        continue;
      }
      for (let d = segment.from; d <= segment.to; d++) lanes[lane].push(d);
      const {event} = segment;
      const bar = el('span', segment.bar ? 'bar fill' : 'bar dot');
      bar.style.gridColumn = `${segment.from - weekStart + 1} / span ${segment.to - segment.from + 1}`;
      bar.style.gridRow = String(lane + 2);
      bar.style.setProperty('--c', `var(--cal-${colorOf(event)})`);
      bar.textContent = event.title;
      week.append(bar);
    }
    hiddenCount.forEach((count, i) => {
      if (!count) return;
      const more = el('span', 'more', `+${count}`);
      more.style.gridColumn = String(i + 1);
      week.append(more);
    });
    box.append(week);
  }
  $('month').replaceChildren(box);
  applyCompact();
  renderDay(data);
}

// 달력 줄이기·펼치기 (다시 그리지 않고 모양만 바꿈)
function applyCompact() {
  $('month').classList.toggle('compact', state.compact);
  const grip = $('month-grip');
  grip.setAttribute('aria-expanded', String(!state.compact));
  grip.setAttribute('aria-label', state.compact ? '달력 펼치기' : '달력 줄이기');
}
function setCompact(compact) {
  if (state.compact === compact) return;
  state.compact = compact;
  morphSwap(applyCompact); // 위아래로 줄고 늘어나는 것도 화면 넘김과 같은 모션
}

// 고른 날 일정 (달력 아래)
function renderDay(data) {
  const day = state.selected;
  const info = data?.days?.[dateOfDay(day)] || {};
  const head = $('day-head');
  head.replaceChildren(el('strong', '', dayLabel(day, {year: true})));
  if (info.lunar) head.append(el('small', '', `음력 ${info.lunar}`));
  if (info.holiday) head.append(el('small', 'hol', info.holiday));
  const shown = shownIds();
  const events = (data?.events || []).filter(e => shown.has(e.calendarId)).filter(e => {
    const [first, last] = spanDays(e);
    return first <= day && day <= last;
  });
  const box = $('day-events');
  if (!data) return box.replaceChildren();
  if (!events.length) {
    const empty = el('button', 'card cal-empty-day', '일정이 없어요 · 눌러서 넣기');
    empty.type = 'button';
    empty.addEventListener('click', () => sheets.openEvent({day}));
    return box.replaceChildren(empty);
  }
  const card = el('div', 'card event-list');
  for (const event of events) card.append(eventRow(event, day));
  box.replaceChildren(card);
}

// 일정 한 줄 (하루 목록·목록 보기·찾기)
function eventRow(event, day, {showDate = false} = {}) {
  const row = el('button', 'ev');
  row.type = 'button';
  row.style.setProperty('--c', `var(--cal-${colorOf(event)})`);
  row.append(el('span', 'stripe'));
  const [a, b] = timeLines(event, day ?? dayOf(event.start));
  const time = el('span', 'time');
  time.append(el('span', '', a), el('span', 'time-end', b));
  row.append(time);
  const what = el('span', 'what');
  what.append(el('strong', '', event.title));
  const [first, last] = spanDays(event);
  const sub = [
    showDate ? dayLabel(first, {short: true, year: true}) : '',
    last > first ? `${dateOfDay(first).slice(5).replace('-', '.')} ~ ${dateOfDay(last).slice(5).replace('-', '.')}` : '',
    event.place, event.repeatText, event.by ? `${event.by} 넣음` : '',
  ].filter(Boolean).join(' · ');
  if (sub) what.append(el('small', '', sub));
  row.append(what);
  const calendar = calendarOf(event.calendarId);
  if (calendar && state.calendars.length > 1) row.append(el('span', 'cal-chip', calendar.name));
  row.addEventListener('click', () => sheets.openEvent({event}));
  return row;
}

// ── 목록 보기 (오늘부터, 또는 찾기 결과) ──
async function renderList() {
  const list = $('list');
  const more = $('list-more');
  if (state.query) {
    more.hidden = true;
    let found;
    try {
      found = (await getJson(`/api/calendar/search?q=${encodeURIComponent(state.query)}`)).events;
    } catch (error) {
      return list.replaceChildren(el('p', 'cal-empty', error.message));
    }
    // 찾기는 숨긴 캘린더도 포함
    if (!found.length) return list.replaceChildren(el('p', 'cal-empty', `"${state.query}" 일정이 없어요.`));
    const upcoming = found.filter(e => e.upcoming);
    const past = found.filter(e => !e.upcoming);
    const nodes = [];
    if (upcoming.length) nodes.push(el('div', 'list-day', '다가오는 일정'), card(upcoming));
    if (past.length) nodes.push(el('div', 'list-day', '지난 일정'), card(past));
    return list.replaceChildren(...nodes);
  }
  const from = todayNum();
  let data;
  try {
    data = await loadRange(from, state.listUntil);
  } catch (error) {
    return list.replaceChildren(el('p', 'cal-empty', error.message));
  }
  const shown = shownIds();
  const byDay = new Map();
  for (const event of data.events.filter(e => shown.has(e.calendarId))) {
    const [first, last] = spanDays(event);
    // 여러 날 일정은 시작한 날(지났으면 오늘)에 한 번
    const day = Math.max(first, from);
    if (last < from) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(event);
  }
  const nodes = [];
  for (const day of [...byDay.keys()].sort((a, b) => a - b)) {
    const label = el('div', `list-day${day === from ? ' today-mark' : ''}`, `${day === from ? '오늘 · ' : ''}${dayLabel(day, {short: true, year: true})}`);
    const holiday = data.days[dateOfDay(day)]?.holiday;
    if (holiday) label.append(el('span', 'hol', holiday));
    const box = el('div', 'card event-list');
    for (const event of byDay.get(day)) box.append(eventRow(event, day));
    nodes.push(label, box);
  }
  if (!nodes.length) nodes.push(el('p', 'cal-empty', `앞으로 ${state.listUntil - from}일 동안 일정이 없어요.`));
  list.replaceChildren(...nodes);
  more.hidden = state.listUntil - from >= 365;
}
// 찾기 결과 묶음 (날짜를 같이 보여줌)
function card(events) {
  const box = el('div', 'card event-list');
  for (const event of events) box.append(eventRow(event, null, {showDate: true}));
  return box;
}

async function render() {
  renderTitle();
  $('month-view').hidden = state.view !== 'month';
  $('list-view').hidden = state.view !== 'list';
  document.querySelector('.cal-page').classList.toggle('list-mode', state.view === 'list');
  if (state.view === 'month') await renderMonth();
  else await renderList();
}

// ── 왼쪽 캘린더 목록 ──
const panel = sidePanel($('panel'));

function renderPanel() {
  const invites = $('invites');
  invites.replaceChildren(...(state.invites.length ? [el('div', 'group-label', '받은 초대')] : []), ...state.invites.map(invite => {
    const box = el('div', 'card invite-card');
    const text = el('p');
    text.append(el('b', '', invite.from || '누군가'), document.createTextNode('님이 '), el('b', '', `'${invite.name}'`),
      document.createTextNode(` 캘린더에 초대했어요 · ${invite.role === 'viewer' ? '보기만' : '편집'}`));
    box.append(text);
    if (invite.members.length) box.append(el('small', '', `함께 보는 사람: ${invite.members.join(', ')}`));
    const buttons = el('div', 'invite-buttons');
    const no = el('button', 'pill-button no', '거절');
    const yes = el('button', 'pill-button yes', '수락');
    no.type = yes.type = 'button';
    no.addEventListener('click', () => answer(invite, false));
    yes.addEventListener('click', () => answer(invite, true));
    buttons.append(no, yes);
    box.append(buttons);
    return box;
  }));

  const groups = $('calendar-groups');
  const mine = state.calendars.filter(c => !c.shared);
  const shared = state.calendars.filter(c => c.shared);
  const nodes = [];
  for (const [label, list] of [['내 캘린더', mine], ['공유 캘린더', shared]]) {
    if (!list.length) continue;
    nodes.push(el('div', 'group-label', label));
    const box = el('div', 'card group');
    for (const calendar of list) box.append(calendarRow(calendar));
    nodes.push(box);
  }
  groups.replaceChildren(...nodes);
}

function calendarRow(calendar) {
  const row = el('div', 'cal-row');
  row.style.setProperty('--c', `var(--cal-${calendar.color})`);
  const toggle = el('button', `cal-check${calendar.hidden ? ' off' : ''}`);
  toggle.type = 'button';
  toggle.setAttribute('role', 'checkbox');
  toggle.setAttribute('aria-checked', String(!calendar.hidden));
  toggle.setAttribute('aria-label', `${calendar.name} 보기`);
  const name = el('button', 'cal-name');
  name.type = 'button';
  name.append(el('span', '', calendar.name));
  if (calendar.isDefault) name.append(el('span', 'tag', '기본'));
  const flip = () => setHidden([calendar.id], !calendar.hidden);
  toggle.addEventListener('click', flip);
  // 이름: 누르면 켜고 끄기, 길게 누르면 이것만 보기
  let timer = null;
  let long = false;
  name.addEventListener('pointerdown', () => {
    long = false;
    timer = setTimeout(() => { long = true; onlyThis(calendar); }, LONG_PRESS_MS);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) name.addEventListener(type, () => clearTimeout(timer));
  name.addEventListener('click', () => { if (!long) flip(); });
  name.addEventListener('contextmenu', event => event.preventDefault());
  row.append(toggle, name);
  if (calendar.shared) {
    const faces = el('span', 'faces');
    for (const member of calendar.members.filter(m => m.status === 'active').slice(0, 3)) faces.append(el('b', '', member.name.slice(0, 1)));
    if (calendar.role === 'viewer') faces.append(el('small', '', '보기만'));
    row.append(faces);
  }
  const more = el('button', 'icon-button small cal-more', '⋯');
  more.type = 'button';
  more.setAttribute('aria-label', `${calendar.name} 설정`);
  more.addEventListener('click', () => sheets.openCalendar(calendar));
  row.append(more);
  return row;
}

// 보기 켜고 끄기: 화면 먼저 바꾸고 서버에 저장 (계정에 저장돼 모든 기기에서 같음)
async function setHidden(ids, hidden) {
  for (const calendar of state.calendars) if (ids.includes(calendar.id)) calendar.hidden = hidden;
  renderPanel();
  render();
  try {
    await Promise.all(ids.map(id => postJson('/api/calendar/calendars/update', {id, hidden})));
  } catch (error) {
    toast(error.message);
  }
}
function onlyThis(calendar) {
  if (navigator.vibrate) navigator.vibrate(10);
  const others = state.calendars.filter(c => c.id !== calendar.id && !c.hidden).map(c => c.id);
  setHidden(others, true);
  if (calendar.hidden) setHidden([calendar.id], false);
  toast(`${calendar.name}만 보여요`);
}

async function answer(invite, accept) {
  try {
    await postJson('/api/calendar/invites/answer', {id: invite.calendarId, accept});
    toast(accept ? `'${invite.name}' 캘린더를 함께 봐요` : '초대를 거절했어요');
    await refresh({calendars: true});
    renderPanel();
  } catch (error) {
    toast(error.message);
  }
}

$('open-list').addEventListener('click', () => {
  renderPanel();
  panel.open();
  loadCalendars().then(renderPanel).catch(() => {});
});
$('show-all').addEventListener('click', () => {
  const hidden = state.calendars.filter(c => c.hidden).map(c => c.id);
  if (hidden.length) setHidden(hidden, false);
});

// ── 시트들 (sheets.js) ──
const sheets = createSheets({state, refresh, renderPanel, calendarOf});
$('new-calendar').addEventListener('click', () => sheets.openNewCalendar());

// ── 움직이기 ──
function goMonth(month, selected) {
  // 다음 달이면 오른쪽에서, 이전 달이면 왼쪽에서 넘어옴 (하루 화면 넘김과 같은 모션)
  const moved = (month.y - state.month.y) * 12 + (month.m - state.month.m);
  state.month = month;
  const grid = monthGrid(month.y, month.m);
  state.selected = selected ?? (todayNum() >= grid.first && todayNum() <= grid.last ? todayNum() : grid.first);
  slideSwap(state.view === 'month' && moved ? (moved > 0 ? 'forward' : 'back') : '', render);
}

$('go-today').addEventListener('click', () => {
  if (state.view === 'list') {
    state.query = '';
    $('search').value = '';
    render();
    return scrollTo({top: 0, behavior: 'smooth'});
  }
  goMonth(ymOf(todayNum()), todayNum());
});

for (const input of document.querySelectorAll('input[name="view"]')) {
  input.addEventListener('change', () => {
    state.view = input.value;
    render();
  });
}
function setView(view) {
  state.view = view;
  document.querySelector(`input[name="view"][value="${view}"]`).checked = true;
  return render();
}
$('open-search').addEventListener('click', async () => {
  await setView('list');
  $('search').focus();
});
let searchTimer = null;
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.query = $('search').value.trim();
    renderList();
  }, 300);
});
$('list-more').addEventListener('click', () => {
  state.listUntil += LIST_DAYS;
  renderList();
});

// 달력: 누르면 그날, 길게 누르면 그날 새 일정, 좌우로 밀면 이전·다음 달
const month = $('month');
let press = null;
month.addEventListener('pointerdown', event => {
  const cell = event.target.closest('.day');
  if (!cell) return;
  press = {day: Number(cell.dataset.day), long: false, timer: setTimeout(() => {
    press.long = true;
    if (navigator.vibrate) navigator.vibrate(10);
    sheets.openEvent({day: press.day});
  }, LONG_PRESS_MS)};
});
const cancelPress = () => { if (press) clearTimeout(press.timer); };
month.addEventListener('pointerup', cancelPress);
month.addEventListener('pointercancel', cancelPress);
month.addEventListener('contextmenu', event => event.preventDefault());
month.addEventListener('click', event => {
  const cell = event.target.closest('.day');
  if (!cell || press?.long) return;
  const day = Number(cell.dataset.day);
  const grid = monthGrid(state.month.y, state.month.m);
  if (day < grid.first || day > grid.last) return goMonth(ymOf(day), day); // 앞·뒤 달 날짜
  state.selected = day;
  for (const node of month.querySelectorAll('.day.selected')) node.classList.remove('selected');
  cell.classList.add('selected');
  setCompact(true);
  loadRange(grid.start, grid.end).then(renderDay).catch(() => {});
});
// 달력 아래 손잡이: 누르면 줄이기·펼치기, 위로 끌면 줄이고 아래로 끌면 펼침
{
  const grip = $('month-grip');
  let from = null;
  let dragged = false;
  grip.addEventListener('touchstart', event => { from = event.touches[0].clientY; dragged = false; }, {passive: true});
  grip.addEventListener('touchend', event => {
    if (from === null) return;
    const dy = event.changedTouches[0].clientY - from;
    from = null;
    if (Math.abs(dy) < 20) return;
    dragged = true;
    setCompact(dy < 0);
  }, {passive: true});
  grip.addEventListener('click', () => {
    if (dragged) { dragged = false; return; }
    setCompact(!state.compact);
  });
}
let swipe = null;
month.addEventListener('touchstart', event => {
  const touch = event.touches[0];
  swipe = event.touches.length === 1 ? {x: touch.clientX, y: touch.clientY, time: performance.now()} : null;
}, {passive: true});
month.addEventListener('touchmove', () => { if (press) clearTimeout(press.timer); }, {passive: true});
month.addEventListener('touchend', event => {
  if (!swipe) return;
  const touch = event.changedTouches[0];
  const dx = touch.clientX - swipe.x;
  const dy = touch.clientY - swipe.y;
  const quick = performance.now() - swipe.time < 700;
  swipe = null;
  if (!quick || Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
  goMonth(addMonths(state.month, dx < 0 ? 1 : -1));
}, {passive: true});

$('add-event').addEventListener('click', () => sheets.openEvent({day: state.view === 'month' ? state.selected : todayNum()}));
// 컴퓨터: 화살표 버튼과 키보드 좌우 화살표로 달 넘기기 (월 보기에서만, 글을 쓰는 중·시트가 열려 있을 때는 아님)
const stepMonth = n => { if (state.view === 'month') goMonth(addMonths(state.month, n)); };
$('prev-month').addEventListener('click', () => stepMonth(-1));
$('next-month').addEventListener('click', () => stepMonth(1));
document.addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (document.querySelector('dialog[open]') || event.target.closest?.('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  stepMonth(event.key === 'ArrowRight' ? 1 : -1);
});

$('month-title').addEventListener('click', () => sheets.openMonthPicker(state.month, picked => goMonth(picked)));

// 앱으로 돌아오면 다른 사람이 바꾼 일정이 있을 수 있어 다시 받음
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refresh({calendars: true}).catch(() => {});
});

// ── 시작 ──
renderTitle();
try {
  await loadCalendars();
  await render();
  if (params.has('invites') || state.invites.length && !sessionStorage.getItem('cal-invites-seen')) {
    sessionStorage.setItem('cal-invites-seen', '1');
    if (state.invites.length) {
      renderPanel();
      panel.open();
    }
  }
} catch (error) {
  $('month').replaceChildren(el('p', 'cal-empty', error.message));
}
