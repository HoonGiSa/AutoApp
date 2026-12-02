// 기상청 단기예보 조회서비스(VilageFcstInfoService_2.0) 응답을 화면용 요약으로 바꿉니다.
// 세 가지를 함께 씁니다.
//   초단기실황(getUltraSrtNcst): 지금 기온·습도·바람·강수   (매시 정각 발표, 약 40분 뒤 제공)
//   초단기예보(getUltraSrtFcst): 앞으로 6시간 하늘·기온      (매시 30분 발표, 약 45분 뒤 제공)
//   단기예보(getVilageFcst):    오늘 최저·최고, 강수확률     (02·05·08·11·14·17·20·23시 발표, 약 10분 뒤 제공)

const KST_MS = 9 * 3600 * 1000;
const pad = n => String(n).padStart(2, '0');

// 한국 시각 기준 날짜·시각 문자열 (YYYYMMDD, HHMM)
function kst(time) {
  const d = new Date(time + KST_MS);
  return {
    date: `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`,
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}
const at = (time, hour, minute) => {
  const {date} = kst(time);
  return {base_date: date, base_time: `${pad(hour)}${pad(minute)}`};
};

// 발표 직후에는 자료가 아직 없을 수 있어 여유 시간을 두고 고릅니다.
export function ncstBase(now) {
  const t = kst(now).minute < 45 ? now - 3600e3 : now;
  return at(t, kst(t).hour, 0);
}
export function ultraFcstBase(now) {
  const t = kst(now).minute < 50 ? now - 3600e3 : now;
  return at(t, kst(t).hour, 30);
}
const VILLAGE_HOURS = [2, 5, 8, 11, 14, 17, 20, 23];
export function villageBase(now) {
  const {hour, minute} = kst(now);
  const minutes = hour * 60 + minute;
  const ready = VILLAGE_HOURS.filter(h => h * 60 + 15 <= minutes);
  if (ready.length) return at(now, ready.at(-1), 0);
  return at(now - 86400e3, 23, 0); // 새벽 2시 15분 전에는 어제 23시 발표
}
// 오늘 최저(06시)·최고(15시)가 모두 들어 있는 발표: 오늘 02시 (그 전이면 어제 23시)
export function minMaxBase(now) {
  const {hour, minute} = kst(now);
  if (hour * 60 + minute >= 2 * 60 + 15) return at(now, 2, 0);
  return at(now - 86400e3, 23, 0);
}
export const todayKst = now => kst(now).date;

// ── 응답 읽기 ──

export class ForecastError extends Error {}

// 기상청 응답에서 항목 목록을 꺼냅니다. 결과 코드가 정상이 아니면 오류를 냅니다.
export function itemsOf(data) {
  const header = data?.response?.header;
  if (!header) throw new ForecastError('기상청 응답 형식이 올바르지 않습니다.');
  if (header.resultCode === '03') return []; // 자료 없음 (발표 직후 등)
  if (header.resultCode !== '00') throw new ForecastError(`기상청 응답 오류 (코드 ${String(header.resultCode).replace(/\D/g, '').slice(0, 3) || '미상'})`);
  const items = data.response.body?.items?.item;
  return Array.isArray(items) ? items : [];
}

const num = value => {
  const n = Number(String(value).replace(/mm|cm/g, ''));
  return Number.isFinite(n) ? n : null;
};

// 강수형태(PTY)와 하늘상태(SKY)로 날씨를 정합니다.
const PTY = {
  1: ['rain', '비'], 2: ['sleet', '비/눈'], 3: ['snow', '눈'],
  5: ['rain', '빗방울'], 6: ['sleet', '빗방울·눈날림'], 7: ['snow', '눈날림'],
};
const SKY = {1: ['clear', '맑음'], 3: ['partly', '구름많음'], 4: ['cloudy', '흐림']};
export function condition(pty, sky) {
  const [code, label] = PTY[pty] || SKY[sky] || ['unknown', '정보 없음'];
  return {condition: code, label};
}

// 바탕색 분위기: 맑음·구름많음은 시간대 색 그대로, 흐림·비·눈은 날씨 색
export function mood(code) {
  return {clear: 'clear', partly: 'clear', cloudy: 'cloudy', rain: 'rain', sleet: 'rain', snow: 'snow'}[code] || 'clear';
}

// 예보 항목을 시각별로 묶습니다: {'20261202 1500': {T1H: 3, SKY: 1, ...}}
function bySlot(items) {
  const slots = new Map();
  for (const item of items) {
    const key = `${item.fcstDate} ${item.fcstTime}`;
    if (!slots.has(key)) slots.set(key, {date: item.fcstDate, time: item.fcstTime});
    slots.get(key)[item.category] = item.fcstValue;
  }
  return [...slots.values()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

export function summarize({ncst, ultra, village, minMax, today}) {
  const observed = Object.fromEntries(ncst.map(item => [item.category, item.obsrValue]));
  const hourly = bySlot(ultra);
  const next = hourly[0] || {};
  const nowCondition = condition(num(observed.PTY), num(next.SKY));

  const todaysVillage = bySlot(village).filter(slot => slot.date === today);
  const todaysMinMax = bySlot(minMax).filter(slot => slot.date === today);
  const pops = todaysVillage.map(slot => num(slot.POP)).filter(v => v !== null);
  const pick = (slots, key) => slots.map(slot => num(slot[key])).find(v => v !== null) ?? null;

  // 오늘 최저·최고 보정: 새벽 2시 예보(TMN·TMX)만 쓰면 예보보다 따뜻해진 날 "지금 16°, 최고 14°"처럼 어색해집니다.
  // 예보값, 지금 관측 기온, 오늘 남은 시간의 시간별 예보(초단기 T1H, 단기 TMP) 중 가장 낮은/높은 값을 씁니다.
  const temps = [
    num(observed.T1H),
    ...hourly.filter(slot => slot.date === today).map(slot => num(slot.T1H)),
    ...todaysVillage.map(slot => num(slot.TMP)),
  ].filter(v => v !== null);
  const forecastMin = pick(todaysMinMax, 'TMN');
  const forecastMax = pick(todaysMinMax, 'TMX');
  const lowest = [forecastMin, ...temps].filter(v => v !== null);
  const highest = [forecastMax, ...temps].filter(v => v !== null);

  const base = ncst[0];
  return {
    now: {
      temp: num(observed.T1H),
      humidity: num(observed.REH),
      wind: num(observed.WSD),
      rain1h: num(observed.RN1),
      ...nowCondition,
      mood: mood(nowCondition.condition),
    },
    today: {
      min: lowest.length ? Math.min(...lowest) : null,
      max: highest.length ? Math.max(...highest) : null,
      pop: pops.length ? Math.max(...pops) : null,
    },
    hourly: hourly.slice(0, 6).map(slot => ({
      time: `${slot.time.slice(0, 2)}:${slot.time.slice(2)}`,
      temp: num(slot.T1H),
      ...condition(num(slot.PTY), num(slot.SKY)),
    })),
    observedAt: base ? `${base.baseDate.slice(0, 4)}-${base.baseDate.slice(4, 6)}-${base.baseDate.slice(6)}T${base.baseTime.slice(0, 2)}:${base.baseTime.slice(2)}:00+09:00` : null,
  };
}
