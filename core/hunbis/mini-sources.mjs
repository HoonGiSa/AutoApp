import {canUse} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';

// 미니앱이 하루 자료를 보는 길 (2026-12-25, 보기만): 날씨 · 내 일정 · 저장한 길과 그 도착 정보.
// - 앱을 연 사람 자신의 것만. 같이 쓰는 앱이라도 내 일정은 내 화면에만.
// - 일정·길은 개인적인 것이라 사람마다 앱마다 처음 한 번 허락을 받음(mini_grants). 날씨는 그냥 됨. 그 기능 권한이 없는 계정은 못 봄.
// - 새 자료 길을 만들지 않고 기능 모듈의 것을 그대로 씀. 일정의 메모와 좌표·주소는 주지 않음(꼭 필요한 것만).
// - 길은 저장한 것만: 아무 곳이나 찾게 하면 ODsay 하루 30회를 앱이 다 써 버림(저장한 길은 12시간 저장된 경로를 씀).
// - 지금 내 위치(here, 2026-12-26): 허락만 여기서 보고, 위치는 폰의 하루 화면이 앱에 바로 건넴 — 서버는 좌표를 받지 않음. 앱이 열려 있을 때만.
// 받은 일정을 앱이 같이 쓰는 내용에 적으려 할 때 묻는 것은 화면(public/hunbis/mini/host.js)이 함.

export const NEEDS = {calendar: '내 일정', transit: '저장한 길', location: '내 위치'};
const SHARES = ['share', 'share-here']; // 같이 쓰는 앱에 내 일정·길 / 내 위치를 적어도 되는지 // 허락이 필요한 것
const SOURCES = {weather: 'weather', events: 'calendar', trips: 'transit', arrivals: 'transit', here: 'location'}; // 부르는 이름 → 기능
const KEEP_MS = {weather: 5 * 60e3, events: 10e3, trips: 10e3, arrivals: 20e3}; // 앱이 자주 불러도 같은 답 (실시간 도착도 20초)
const EVENTS_MAX = 200;
const pick = (from, keys) => Object.fromEntries(keys.filter(key => from?.[key] !== undefined && from[key] !== null).map(key => [key, from[key]]));

const kst = ms => new Date(ms + 9 * 3600e3).toISOString();
export const shapeWeather = data => ({
  place: data.place, now: pick(data.now, ['temp', 'condition', 'label', 'humidity', 'wind', 'rain1h']), today: pick(data.today, ['min', 'max', 'pop']),
  hourly: (data.hourly || []).map(one => pick(one, ['date', 'time', 'temp', 'condition', 'label', 'pop'])),
  daily: (data.daily || []).map(one => pick(one, ['date', 'min', 'max', 'am', 'pm'])),
  ...(data.air && !data.air.unavailable ? {air: pick(data.air, ['pm10', 'pm10Grade', 'pm25', 'pm25Grade'])} : {}),
  ...(data.uv && !data.uv.unavailable ? {uv: pick(data.uv, ['value', 'level'])} : {}),
  ...(data.sun ? {sun: pick(data.sun, ['sunrise', 'sunset'])} : {}),
});
export function shapeEvents({events, days}, calendars) {
  const names = new Map(calendars.map(one => [one.id, one]));
  return {
    events: events.slice(0, EVENTS_MAX).map(event => {
      const last = event.allDay ? event.end - 1 : event.end;
      return {id: event.key, title: event.title, date: kst(event.start).slice(0, 10), endDate: kst(last).slice(0, 10), allDay: event.allDay,
        ...(event.allDay ? {} : {time: kst(event.start).slice(11, 16), endTime: kst(event.end).slice(11, 16)}), ...(event.place ? {place: event.place} : {}), calendar: names.get(event.calendarId)?.name || ''};
    }),
    holidays: Object.fromEntries(Object.entries(days).filter(([, info]) => info.holiday).map(([date, info]) => [date, info.holiday])),
  };
}
export const shapeArrivals = (name, found) => ({
  trip: name, from: found.from, to: found.to, minutes: found.best?.minutes ?? null, transfers: found.best?.transfers ?? null, steps: found.best?.steps || [],
  stops: Array.isArray(found.bestLiveArrivals) ? found.bestLiveArrivals.map(stop => ({at: stop.at, lines: stop.lines.map(line => ({line: line.line, next: line.next}))})) : [],
});

// 만든 앱을 시험할 때 줄 자료 (mini-try.mjs) — 진짜와 같은 모양 (테스트가 견줌)
export function sampleSources(now = Date.now()) {
  const day = n => kst(now + n * 864e5).slice(0, 10);
  const half = {condition: 'clear', label: '맑음', pop: 10};
  return {
    weather: {place: '서울 중구', now: {temp: 3.4, condition: 'partly', label: '구름많음', humidity: 48, wind: 2.1, rain1h: 0}, today: {min: -2, max: 6, pop: 30},
      hourly: Array.from({length: 12}, (_, i) => { const at = kst(now + (i + 1) * 3600e3); return {date: at.slice(0, 10), time: `${at.slice(11, 13)}:00`, temp: 3 + (i % 5), condition: i > 8 ? 'rain' : 'partly', label: i > 8 ? '비' : '구름많음', pop: i > 8 ? 70 : 20}; }),
      daily: Array.from({length: 7}, (_, i) => ({date: day(i), min: -2 - i, max: 6 - i, am: half, pm: half})),
      air: {pm10: 41, pm10Grade: '보통', pm25: 38, pm25Grade: '나쁨'}, uv: {value: 1, level: '낮음'}, sun: {sunrise: '07:45', sunset: '17:19'}},
    events: {events: [
      {id: 'a@1', title: '어린이집 상담', date: day(0), endDate: day(0), allDay: false, time: '15:00', endTime: '16:00', place: '햇살어린이집', calendar: '가족'},
      {id: 'b@1', title: '저녁 모임이 있어서 조금 늦게 들어오는 날', date: day(1), endDate: day(1), allDay: false, time: '19:00', endTime: '21:00', calendar: '내 캘린더'},
      {id: 'c@1', title: '가족 여행', date: day(2), endDate: day(4), allDay: true, place: '강릉', calendar: '가족'}], holidays: {[day(3)]: '공휴일'}},
    trips: [{name: '출근', from: '우리 집', to: '회사'}, {name: '퇴근', from: '회사', to: '우리 집'}],
    arrivals: {trip: '출근', from: '우리 집', to: '회사', minutes: 45, transfers: 1, steps: ['도보 5분', '버스 5626: 아파트 앞 → 시청역 (8정거장, 20분)', '지하철 2호선: 시청 → 강남 (12정거장, 18분)'],
      stops: [{at: '아파트 앞', lines: [{line: '5626', next: ['약 3분 후 · 2정류장 전', '약 14분 후']}]}, {at: '시청', lines: [{line: '2호선', next: ['약 2분 후']}]}]},
  };
}

// modules: 기능 모듈 목록 · userData(userId) → key => 계정별 저장 값
export function createMiniSources({store, modules = [], userData = () => () => null, now = Date.now}) {
  const kept = new Map();
  const module = id => modules.find(one => one.id === id);
  const tool = (id, name) => module(id)?.tools?.find(one => one.name === name);
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const read = {
    weather: async (account, {place}) => shapeWeather(await tool('weather', 'weather').run({args: place ? {place: String(place).slice(0, 40)} : {}, account, userData: userData(account.id)})),
    async events(account, {from, to}) {
      const {service} = module('calendar');
      const start = from || kst(now()).slice(0, 10);
      const end = to || start;
      if (!DATE.test(start) || !DATE.test(end)) throw new ApiError(400, "날짜는 'YYYY-MM-DD'로 적어 주세요.");
      const calendars = service.overview(account).calendars.filter(one => !one.hidden); // 달력에 켜 둔 것만
      return shapeEvents(await service.events(account, {from: start, to: end, calendarIds: calendars.map(one => one.id)}), calendars);
    },
    trips: async account => (await tool('transit', 'saved_trips').run({args: {}, account, userData: userData(account.id)})).trips.map(one => pick(one, ['name', 'from', 'to'])),
    async arrivals(account, {trip}) {
      if (!trip) throw new ApiError(400, "저장한 길 이름을 주세요(예: haru.arrivals('출근')). 이름은 haru.trips()에 있어요.");
      return shapeArrivals(String(trip), await tool('transit', 'routes').run({args: {trip: String(trip)}, account, userData: userData(account.id)})); // from·to는 안 받음
    },
  };

  // 앱이 부름 → {value} · {ask: 'calendar'} 아직 안 물음 · {denied: 이름} 허락 안 함
  async function get(account, app, what, args = {}) {
    if (!Object.hasOwn(SOURCES, String(what))) throw new ApiError(400, '볼 수 없는 자료예요.');
    const feature = SOURCES[what];
    if (feature !== 'location' && (!module(feature) || !canUse(account, feature))) throw new ApiError(403, '이 계정에서는 쓸 수 없는 자료예요.');
    if (NEEDS[feature]) {
      const allowed = store.grants(app.id, account.id)[feature];
      if (allowed === undefined) return {ask: feature};
      if (!allowed) return {denied: NEEDS[feature]};
    }
    if (what === 'here') return {value: true}; // 위치는 화면이 폰에서 직접
    const key = JSON.stringify([account.id, what, args]);
    const t = now();
    for (const [old, one] of kept) if (one.until <= t) kept.delete(old);
    if (!kept.has(key)) {
      const value = read[what](account, args);
      kept.set(key, {until: t + KEEP_MS[what], value});
      value.catch(() => kept.delete(key));
    }
    return {value: await kept.get(key).value};
  }
  function allow(account, app, what, yes) {
    if (!Object.hasOwn(NEEDS, String(what)) && !SHARES.includes(what)) throw new ApiError(400, '볼 수 없는 자료예요.');
    store.setGrant(app.id, account.id, what, yes === true);
    return stateOf(account, app);
  }
  // 메뉴의 '하루 자료' 칸: 이 앱이 물어본 적 있는 것만
  const stateOf = (account, app) => { const grants = store.grants(app.id, account.id); return {asked: Object.entries(NEEDS).filter(([what]) => grants[what] !== undefined).map(([what, name]) => ({what, name, allowed: grants[what]})), share: grants.share === true, shareHere: grants['share-here'] === true}; };
  return {get, allow, stateOf};
}
