// 기상청 중기예보 조회서비스(MidFcstInfoService): 4일 뒤 ~ 10일 뒤의 오전·오후 날씨, 강수확률, 최저·최고 기온.
//   육상예보(getMidLandFcst): 넓은 권역 코드(예: 서울·인천·경기 11B00000)
//   기온(getMidTa): 도시 코드(예: 서울 11B10101)
// 발표는 2026.11.26.부터 하루 1회 18시 (그 전에는 06시·18시). 18시 발표는 5일 뒤~10일 뒤를 담고, 최근 24시간 자료만 제공됩니다.
// 위치는 가장 가까운 도시로 고릅니다. 도시 코드는 활용가이드의 '중기기온예보구역코드(2025.12)' 표와 맞춰 두었습니다.

import {condition} from './forecast.mjs';

// 기온 예보 도시 (코드, 이름, 위도, 경도, 권역 코드). 가까운 도시를 고르는 데 씁니다.
export const MID_CITIES = [
  ['11B10101', '서울', 37.5665, 126.978, '11B00000'],
  ['11B10103', '광명', 37.4786, 126.8646, '11B00000'],
  ['11B10102', '과천', 37.4292, 126.9876, '11B00000'],
  ['11B20201', '인천', 37.4563, 126.7052, '11B00000'],
  ['11B20204', '부천', 37.5034, 126.766, '11B00000'],
  ['11B20102', '김포', 37.6153, 126.7156, '11B00000'],
  ['11B20302', '고양', 37.6584, 126.832, '11B00000'],
  ['11B20305', '파주', 37.76, 126.7802, '11B00000'],
  ['11B20301', '의정부', 37.7381, 127.0337, '11B00000'],
  ['11B20502', '남양주', 37.636, 127.2165, '11B00000'],
  ['11B20605', '성남', 37.42, 127.1265, '11B00000'],
  ['11B20602', '안양', 37.3943, 126.9568, '11B00000'],
  ['11B20601', '수원', 37.2636, 127.0286, '11B00000'],
  ['11B20612', '용인', 37.2411, 127.1776, '11B00000'],
  ['11B20604', '화성', 37.1995, 126.8312, '11B00000'],
  ['11B20606', '평택', 36.9921, 127.1129, '11B00000'],
  ['11B20701', '이천', 37.2723, 127.435, '11B00000'],
  ['11D10301', '춘천', 37.8813, 127.7298, '11D10000'],
  ['11D10401', '원주', 37.3422, 127.9202, '11D10000'],
  ['11D20501', '강릉', 37.7519, 128.8761, '11D20000'],
  ['11C10301', '청주', 36.6424, 127.489, '11C10000'],
  ['11C20401', '대전', 36.3504, 127.3845, '11C20000'],
  ['11C20101', '서산', 36.7848, 126.45, '11C20000'],
  ['11F10201', '전주', 35.8242, 127.148, '11F10000'],
  ['11F20501', '광주', 35.1595, 126.8526, '11F20000'],
  ['21F20801', '목포', 34.8118, 126.3922, '11F20000'],
  ['11F20401', '여수', 34.7604, 127.6622, '11F20000'],
  ['21F10501', '군산', 35.9676, 126.7366, '11F10000'],
  ['11C20404', '세종', 36.48, 127.289, '11C20000'],
  ['11H10501', '안동', 36.5684, 128.7294, '11H10000'],
  ['11G00401', '서귀포', 33.2541, 126.56, '11G00000'],
  ['11H10701', '대구', 35.8714, 128.6014, '11H10000'],
  ['11H10201', '포항', 36.019, 129.3435, '11H10000'],
  ['11H20101', '울산', 35.5384, 129.3114, '11H20000'],
  ['11H20201', '부산', 35.1796, 129.0756, '11H20000'],
  ['11H20301', '창원', 35.2279, 128.6811, '11H20000'],
  ['11G00201', '제주', 33.4996, 126.5312, '11G00000'],
].map(([code, name, lat, lon, land]) => ({code, name, lat, lon, land}));

// 권역마다 기온 코드가 맞지 않을 때 대신 쓸 대표 도시
export const LAND_CAPITAL = {
  '11B00000': '11B10101', '11D10000': '11D10301', '11D20000': '11D20501', '11C10000': '11C10301', '11C20000': '11C20401',
  '11F10000': '11F10201', '11F20000': '11F20501', '11H10000': '11H10701', '11H20000': '11H20201', '11G00000': '11G00201',
};

export function nearestCity(lat, lon) {
  let best = MID_CITIES[0];
  let bestDistance = Infinity;
  for (const city of MID_CITIES) {
    const distance = (city.lat - lat) ** 2 + ((city.lon - lon) * Math.cos(lat * Math.PI / 180)) ** 2;
    if (distance < bestDistance) {
      best = city;
      bestDistance = distance;
    }
  }
  return best;
}

const KST_MS = 9 * 3600 * 1000;
const pad = n => String(n).padStart(2, '0');

// 가장 최근 발표 시각 'YYYYMMDDHHMM' (발표 후 20분 여유)
// 가장 최근 18시 발표 'YYYYMMDD1800' (발표 후 20분 여유: 18시 20분 전이면 어제 18시)
export function midBase(now) {
  const d = new Date(now + KST_MS - 20 * 60 * 1000);
  const base = d.getUTCHours() >= 18 ? d : new Date(d.getTime() - 86400e3);
  return `${base.getUTCFullYear()}${pad(base.getUTCMonth() + 1)}${pad(base.getUTCDate())}1800`;
}

// 바로 앞 발표 = 전날 18시
export function previousRelease(tmFc) {
  // 06시 발표는 2026.11.26.부터 없으므로, 앞 발표는 항상 전날 18시입니다.
  const day = new Date(Date.UTC(Number(tmFc.slice(0, 4)), Number(tmFc.slice(4, 6)) - 1, Number(tmFc.slice(6, 8))) - 86400e3);
  return `${day.getUTCFullYear()}${pad(day.getUTCMonth() + 1)}${pad(day.getUTCDate())}1800`;
}

// 예보 문구('흐리고 비', '구름많고 눈' 등)를 날씨 종류로
export function textCondition(text = '') {
  if (/비|소나기/.test(text) && /눈/.test(text)) return {condition: 'sleet', label: text};
  if (/비|소나기/.test(text)) return {condition: 'rain', label: text};
  if (/눈/.test(text)) return {condition: 'snow', label: text};
  if (/흐림|흐리/.test(text)) return {condition: 'cloudy', label: text};
  if (/구름/.test(text)) return {condition: 'partly', label: text};
  if (/맑/.test(text)) return {condition: 'clear', label: text};
  return condition(null, null);
}

const number = value => (value === undefined || value === null || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null);

// 발표일 기준 n일 뒤 (n = 3~10) 항목을 날짜별로 정리합니다. 예전 형식(3일 뒤부터)·지금 형식(4일 뒤부터) 모두 읽습니다.
export function parseMid(land, ta, tmFc) {
  const base = Date.UTC(Number(tmFc.slice(0, 4)), Number(tmFc.slice(4, 6)) - 1, Number(tmFc.slice(6, 8)));
  const days = [];
  for (let n = 3; n <= 10; n++) {
    const am = land[`wf${n}Am`] ?? land[`wf${n}`];
    const pm = land[`wf${n}Pm`] ?? land[`wf${n}`];
    if (am === undefined && pm === undefined) continue;
    const date = new Date(base + n * 86400e3);
    days.push({
      date: `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`,
      min: number(ta[`taMin${n}`]),
      max: number(ta[`taMax${n}`]),
      am: am === undefined ? null : {...textCondition(am), pop: number(land[`rnSt${n}Am`] ?? land[`rnSt${n}`])},
      pm: pm === undefined ? null : {...textCondition(pm), pop: number(land[`rnSt${n}Pm`] ?? land[`rnSt${n}`])},
    });
  }
  return days;
}
