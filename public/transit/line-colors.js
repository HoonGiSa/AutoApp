// 노선 색과 짧은 이름. 지하철은 노선 공식 색, 버스는 번호로 종류를 추정한 색입니다.

const WALK = 3;
const BUS = 2;
const SUBWAY = 1;

const SUBWAY_NUMBERED = {
  1: '#0052A4', 2: '#00A84D', 3: '#EF7C1C', 4: '#00A5DE', 5: '#996CAC',
  6: '#CD7C2F', 7: '#747F00', 8: '#E6186C', 9: '#BDB092',
};
// '인천 1호선'처럼 숫자가 겹치는 노선이 있으므로 이름 있는 노선을 먼저 봅니다.
const SUBWAY_NAMED = [
  [/신분당/, '#D4003B'],
  [/수인|분당/, '#F5A200'],
  [/경의|중앙/, '#77C4A3'],
  [/공항/, '#0090D2'],
  [/경춘/, '#0C8E72'],
  [/서해/, '#81A914'],
  [/신림/, '#6789CA'],
  [/우이/, '#B0CE18'],
  [/GTX/i, '#9A6292'],
  [/김포/, '#A17800'],
  [/인천/, '#7CA8D5'],
  [/의정부/, '#FDA600'],
  [/용인|에버라인/, '#56AD2D'],
];

const BUS_RED = '#E60012'; // 광역(9xxx, M버스)
const BUS_GREEN = '#5BB025'; // 지선(4자리)·마을버스
const BUS_BLUE = '#3D5BAB'; // 간선(3자리) 등
const OTHER = '#5A6B7C';

export function lineColor(type, name = '') {
  const value = String(name);
  if (type === SUBWAY) {
    const named = SUBWAY_NAMED.find(([pattern]) => pattern.test(value));
    if (named) return named[1];
    const number = value.match(/(\d)\s*호선/)?.[1];
    return SUBWAY_NUMBERED[number] || OTHER;
  }
  if (type === BUS) {
    const bus = value.replace(/\s/g, '');
    if (/^M/i.test(bus) || /^9\d{3}/.test(bus) || /광역|직행/.test(bus)) return BUS_RED;
    if (/^\d{4}/.test(bus) || /^[가-힣]+\d{1,2}(-\d)?$/.test(bus)) return BUS_GREEN;
    return BUS_BLUE;
  }
  if (type === WALK) return null;
  return OTHER;
}

// '수도권 7호선' → '7호선'
export function shortLine(name = '') {
  return String(name).replace(/^수도권\s*/, '').trim() || '노선';
}
