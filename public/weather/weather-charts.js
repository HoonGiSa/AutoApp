// 날씨 화면의 자세한 조각: 시간별 기온 그래프(가로로 넘김), 생활 정보 칸(미세먼지·자외선·일출일몰), 주간 예보.
import {weatherIcon, nightAt} from '/weather/icons.js';
import {degrees} from '/weather/weather-data.js';
import {el} from '/weather/weather-view.js';

const COLUMN = 54; // 시간 한 칸 너비(px)
const GRAPH_HEIGHT = 74;
const SVG_NS = 'http://www.w3.org/2000/svg';
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}

const hourLabel = time => `${Number(time.slice(0, 2))}시`;

// '오늘', '내일', '모레', 그 뒤는 요일
export function dayName(date, todayDate) {
  const diff = Math.round((Date.parse(date) - Date.parse(todayDate)) / 86400e3);
  if (diff === 0) return '오늘';
  if (diff === 1) return '내일';
  if (diff === 2) return '모레';
  return `${WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]}요일`;
}

// ── 시간별 예보: 옆으로 넘기는 기온 그래프 ──
export function hourlyChart(weather) {
  const hours = weather.hourly.filter(h => typeof h.temp === 'number');
  const wrap = el('div', 'hourly-scroll');
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', '시간별 예보 (옆으로 넘겨 보세요)');
  if (!hours.length) {
    wrap.append(el('p', 'widget-empty', '시간별 예보가 없어요.'));
    return wrap;
  }
  const width = hours.length * COLUMN;
  const inner = el('div', 'hourly-inner');
  inner.style.width = `${width}px`;
  const today = weather.daily?.[0]?.date ?? hours[0].date;

  // 윗줄: 날짜(첫 칸·자정), 시각, 날씨 아이콘
  const head = el('div', 'hourly-row');
  hours.forEach((hour, index) => {
    const newDay = index === 0 || hour.date !== hours[index - 1].date;
    const cell = el('div', 'hourly-cell' + (newDay && index > 0 ? ' day-start' : ''));
    const icon = el('span', `weather-icon small mood-${hour.condition}`);
    icon.innerHTML = weatherIcon(hour.condition, nightAt(hour.time)); // icons.js에 직접 적은 SVG
    icon.setAttribute('aria-label', hour.label);
    cell.append(el('span', 'hourly-day', newDay ? dayName(hour.date, today) : ''), el('span', 'hourly-time', hourLabel(hour.time)), icon);
    head.append(cell);
  });

  // 가운데: 기온 꺾은선 (점 위에 기온)
  const temps = hours.map(h => h.temp);
  const low = Math.min(...temps);
  const span = Math.max(Math.max(...temps) - low, 4); // 기온 차가 작아도 너무 출렁이지 않게
  const y = temp => 22 + (GRAPH_HEIGHT - 32) * (1 - (temp - low) / span);
  const svg = svgEl('svg', {class: 'hourly-graph', width, height: GRAPH_HEIGHT, viewBox: `0 0 ${width} ${GRAPH_HEIGHT}`, 'aria-hidden': 'true'});
  const points = hours.map((hour, index) => [index * COLUMN + COLUMN / 2, y(hour.temp)]);
  svg.append(svgEl('polyline', {points: points.map(point => point.join(',')).join(' '), class: 'hourly-line'}));
  points.forEach(([px, py], index) => {
    svg.append(svgEl('circle', {cx: px, cy: py, r: 3, class: 'hourly-dot'}));
    const label = svgEl('text', {x: px, y: py - 9, class: 'hourly-temp'});
    label.textContent = degrees(hours[index].temp);
    svg.append(label);
  });

  // 아랫줄: 강수확률 (30% 이상은 파랗게)
  const pops = el('div', 'hourly-row');
  for (const hour of hours) {
    const pop = typeof hour.pop === 'number' ? hour.pop : null;
    const cell = el('div', 'hourly-cell');
    cell.append(el('span', 'hourly-pop' + (pop !== null && pop >= 30 ? ' wet' : ''), pop === null ? '–' : `${pop}%`));
    pops.append(cell);
  }

  inner.append(head, svg, pops);
  wrap.append(inner);
  return wrap;
}

// ── 생활 정보: 미세먼지·초미세먼지·자외선·일출일몰 ──
const DUST_HUE = {좋음: 'hue-sky', 보통: 'hue-mint', 나쁨: 'hue-peach', 매우나쁨: 'hue-rose'};
const UV_HUE = {낮음: 'hue-mint', 보통: 'hue-butter', 높음: 'hue-peach', 매우높음: 'hue-rose', 위험: 'hue-lavender'};

function tile(title, value, detail, hue = '') {
  const box = el('div', `info-tile ${hue}`.trim());
  box.append(el('span', 'info-title', title), el('strong', 'info-value', value), el('span', 'info-detail', detail));
  return box;
}

export function infoTiles(weather) {
  const grid = el('div', 'info-grid');
  const notes = [];
  const air = weather.air || {};
  if (air.unavailable) {
    grid.append(tile('미세먼지', '–', '준비 중'), tile('초미세먼지', '–', '준비 중'));
    notes.push(air.unavailable);
  } else {
    grid.append(
      tile('미세먼지', air.pm10Grade ?? '–', air.pm10 != null ? `${air.pm10}㎍/㎥` : '측정값 없음', DUST_HUE[air.pm10Grade]),
      tile('초미세먼지', air.pm25Grade ?? '–', air.pm25 != null ? `${air.pm25}㎍/㎥` : '측정값 없음', DUST_HUE[air.pm25Grade]),
    );
  }
  const uv = weather.uv || {};
  if (uv.unavailable) {
    grid.append(tile('자외선', '–', '준비 중'));
    notes.push(uv.unavailable);
  } else {
    const detail = uv.max != null && uv.max !== uv.value ? `지금 ${uv.value} · 낮 최고 ${uv.max}` : `지수 ${uv.value ?? '–'}`;
    grid.append(tile('자외선', uv.level ?? '–', detail, UV_HUE[uv.level]));
  }
  const sun = weather.sun || {};
  grid.append(tile('일몰', sun.sunset ?? '–', sun.sunrise ? `일출 ${sun.sunrise}` : '', 'hue-butter'));

  const box = el('div', 'info-wrap');
  box.append(grid);
  if (air.station) box.append(el('p', 'info-note', `미세먼지 측정소: ${air.station}${air.measuredAt ? ` · ${air.measuredAt.slice(11)} 기준` : ''}`));
  for (const note of notes) box.append(el('p', 'info-note', note));
  return box;
}

// ── 주간 예보: 두 열, 왼쪽 열 위→아래 다음 오른쪽 열 위→아래 (네이버 날씨처럼) ──
// 한 줄: 요일·날짜 | 오전(강수확률·아이콘) | 오후 | 최저(파랑) 최고(빨강). 오늘·내일 줄은 옅은 바탕으로 강조합니다.
function halfDay(part, label) {
  const box = el('div', 'daily-half');
  box.setAttribute('aria-label', `${label} ${part?.label ?? '정보 없음'}${part?.pop != null ? `, 강수확률 ${part.pop}%` : ''}`);
  const icon = el('span', `weather-icon tiny${part ? ` mood-${part.condition}` : ' empty'}`);
  if (part) icon.innerHTML = weatherIcon(part.condition, false); // icons.js에 직접 적은 SVG
  box.append(el('span', 'daily-pop' + (part?.pop >= 30 ? ' wet' : ''), part?.pop != null ? `${part.pop}%` : ''), icon);
  return box;
}

function dayRow(day, today) {
  const [, month, date] = day.date.split('-');
  const label = dayName(day.date, today);
  const weekday = new Date(`${day.date}T12:00:00Z`).getUTCDay();
  const row = el('div', 'daily-row' + (label === '오늘' || label === '내일' ? ' near' : '') + (weekday === 0 ? ' sunday' : weekday === 6 ? ' saturday' : ''));
  const name = el('div', 'daily-name');
  name.append(el('strong', '', label.replace('요일', '')), el('span', '', `${month}.${date}.`));
  const temps = el('div', 'daily-temps');
  temps.append(el('span', 'daily-min', degrees(day.min)), el('span', 'daily-max', degrees(day.max)));
  row.append(name, halfDay(day.am, '오전'), halfDay(day.pm, '오후'), temps);
  return row;
}

export function dailyList(weather) {
  const days = (weather.daily || []).slice(0, 10);
  const today = days[0]?.date;
  const half = Math.ceil(days.length / 2);
  const list = el('div', 'daily-list');
  for (const part of [days.slice(0, half), days.slice(half)]) {
    if (!part.length) continue;
    const column = el('div', 'daily-column');
    const head = el('div', 'daily-head');
    head.append(el('span', '', ''), el('span', '', '오전'), el('span', '', '오후'), el('span', '', '최저 최고'));
    column.append(head, ...part.map(day => dayRow(day, today)));
    list.append(column);
  }
  return list;
}
