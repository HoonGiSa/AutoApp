// 날씨 요약을 그리는 조각. 날씨 화면과 홈 위젯이 함께 씁니다.
import {weatherIcon, nightAt} from '/weather/icons.js';
import {degrees} from '/weather/weather-data.js';

export function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// 큰 아이콘 + 기온 + 날씨 이름 + 최저/최고
export function currentBlock(weather, {large = false} = {}) {
  const box = el('div', 'weather-now' + (large ? ' large' : ''));
  const icon = el('span', `weather-icon mood-${weather.now.condition}`);
  icon.innerHTML = weatherIcon(weather.now.condition); // icons.js에 직접 적은 SVG
  const text = el('div', 'weather-now-text');
  const temp = el('strong', 'weather-temp', degrees(weather.now.temp));
  const label = el('span', 'weather-label', weather.now.label);
  const range = el('span', 'weather-range', `최저 ${degrees(weather.today.min)} · 최고 ${degrees(weather.today.max)}`);
  text.append(temp, label, range);
  box.append(icon, text);
  return box;
}

// 강수확률·습도·바람
export function factsLine(weather) {
  const facts = [
    weather.today.pop != null ? `강수확률 ${weather.today.pop}%` : null,
    weather.now.humidity != null ? `습도 ${weather.now.humidity}%` : null,
    weather.now.wind != null ? `바람 ${weather.now.wind}m/s` : null,
  ].filter(Boolean);
  return el('div', 'weather-facts', facts.join(' · '));
}

// 시간별 예보 (count개)
export function hourlyStrip(weather, count = 6) {
  const strip = el('div', 'weather-hourly');
  for (const hour of weather.hourly.slice(0, count)) {
    const cell = el('div', 'weather-hour');
    const icon = el('span', `weather-icon small mood-${hour.condition}`);
    icon.innerHTML = weatherIcon(hour.condition, nightAt(hour.time));
    icon.setAttribute('aria-label', hour.label);
    cell.append(el('span', 'weather-hour-time', hour.time.replace(':00', '시')), icon, el('span', 'weather-hour-temp', degrees(hour.temp)));
    strip.append(cell);
  }
  return strip;
}
