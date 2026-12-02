// 날씨에서만 쓰는 아이콘. 밤(19시~6시)에는 맑음·구름많음을 달 모양으로 바꿉니다.
import {svg} from '/shell.js';

const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>';
const MOON = '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>';
const CLOUD = '<path d="M7 19h10a4.5 4.5 0 0 0 .4-9A6 6 0 0 0 6 11.5 3.8 3.8 0 0 0 7 19z"/>';
const SMALL_SUN = '<circle cx="8" cy="8" r="3"/><path d="M8 2v1.2M3 3l.9.9M2 8h1.2M13 3l-.9.9"/>';
const SMALL_MOON = '<path d="M11 9.5A4.5 4.5 0 0 1 5 3.5a4.5 4.5 0 1 0 6 6z"/>';
const SMALL_CLOUD = '<path d="M9 20h8.5a3.8 3.8 0 0 0 .3-7.6A5 5 0 0 0 8.2 14 3 3 0 0 0 9 20z"/>';
const RAIN_CLOUD = '<path d="M7 15h10a4.2 4.2 0 0 0 .4-8.4A5.6 5.6 0 0 0 6 8 3.5 3.5 0 0 0 7 15z"/>';
const DROPS = '<path d="M8 18l-1 2.5M12 18l-1 2.5M16 18l-1 2.5"/>';
const FLAKES = '<path d="M8 19v.01M12 18v.01M16 19v.01M10 21.5v.01M14 21.5v.01"/>';

export function weatherIcon(condition, night = isNight()) {
  switch (condition) {
    case 'clear': return svg(night ? MOON : SUN);
    case 'partly': return svg((night ? SMALL_MOON : SMALL_SUN) + SMALL_CLOUD);
    case 'cloudy': return svg(CLOUD);
    case 'rain': return svg(RAIN_CLOUD + DROPS);
    case 'sleet': return svg(RAIN_CLOUD + '<path d="M8 18l-1 2.5M16 18l-1 2.5"/><path d="M12 19.5v.01"/>');
    case 'snow': return svg(RAIN_CLOUD + FLAKES);
    default: return svg(CLOUD);
  }
}

export function isNight(date = new Date()) {
  const hour = date.getHours();
  return hour >= 19 || hour < 6;
}

// 시간별 예보의 "15:00" 같은 시각으로 밤인지 봅니다.
export const nightAt = time => {
  const hour = Number(time.slice(0, 2));
  return hour >= 19 || hour < 6;
};
