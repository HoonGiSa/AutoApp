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

// ── 주간 예보: 날짜 · 오전 · 오후 · 최저~최고 막대 ──
function halfDay(part, label) {
  const box = el('div', 'daily-half');
  box.setAttribute('aria-label', `${label} ${part?.label ?? '정보 없음'}${part?.pop != null ? `, 강수확률 ${part.pop}%` : ''}`);
  if (!part) {
    box.append(el('span', 'daily-pop', ''), el('span', 'weather-icon tiny empty'));
    return box;
  }
  const icon = el('span', `weather-icon tiny mood-${part.condition}`);
  icon.innerHTML = weatherIcon(part.condition, false);
  box.append(el('span', 'daily-pop' + (part.pop >= 30 ? ' wet' : ''), part.pop != null ? `${part.pop}%` : ''), icon);
  return box;
}

export function dailyList(weather) {
  const days = weather.daily || [];
  const list = el('div', 'daily-list');
  const temps = days.flatMap(day => [day.min, day.max]).filter(v => typeof v === 'number');
  const low = Math.min(...temps);
  const range = Math.max(Math.max(...temps) - low, 1);
  const today = days[0]?.date;
  for (const day of days) {
    const [, month, date] = day.date.split('-');
    const name = el('div', 'daily-name');
    name.append(el('strong', '', dayName(day.date, today)), el('span', '', `${Number(month)}.${Number(date)}.`));

    // 최저~최고 막대: 전체 기간의 가장 낮은~높은 기온 위에 그날 범위를 칠합니다.
    const bar = el('span', 'daily-bar');
    const fill = el('i', '');
    if (typeof day.min === 'number' && typeof day.max === 'number') {
      fill.style.left = `${((day.min - low) / range) * 100}%`;
      fill.style.width = `${Math.max(((day.max - day.min) / range) * 100, 4)}%`;
    }
    bar.append(fill);
    const tempBox = el('div', 'daily-temps');
    tempBox.append(el('span', 'daily-min', degrees(day.min)), bar, el('span', 'daily-max', degrees(day.max)));

    const row = el('div', 'daily-row');
    row.append(name, halfDay(day.am, '오전'), halfDay(day.pm, '오후'), tempBox);
    list.append(row);
  }
  return list;
}
