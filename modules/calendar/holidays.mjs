import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';

// 공휴일: 한국천문연구원 특일 정보(공공데이터포털 SpcdeInfoService/getRestDeInfo, 대체·임시 공휴일 포함).
// 인증키는 공공데이터포털 키(KMA_API_KEY, 다른 키를 쓰려면 KASI_API_KEY). 해마다 한 번 받아 12시간 쓰고,
// 받은 값은 파일(data/calendar-holidays.json)에도 둬서 서버를 다시 켜거나 API가 안 될 때 씁니다.
// 실패해도 오류를 내지 않고 빈 목록(달력은 공휴일 표시만 빠짐).

const URL_BASE = 'https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo';
const FRESH_MS = 12 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000; // 실패하면 10분 뒤 다시

const dateOf = locdate => {
  const text = String(locdate);
  return /^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}` : null;
};

// 응답 → {'2026-12-25': '기독탄신일', ...} (같은 날 두 이름이면 '·'로 이음)
export function parseHolidays(data) {
  const header = data?.response?.header;
  if (header && header.resultCode !== '00') throw new Error(`특일 정보 응답 오류 (코드 ${String(header.resultCode).replace(/\D/g, '') || '미상'})`);
  const items = data?.response?.body?.items?.item;
  const list = Array.isArray(items) ? items : items ? [items] : [];
  const days = {};
  for (const item of list) {
    const date = dateOf(item.locdate);
    if (!date || item.isHoliday !== 'Y') continue;
    const name = String(item.dateName || '공휴일').trim().replace(/^1월1일$/, '신정').replace(/^기독탄신일$/, '성탄절');
    days[date] = days[date] && !days[date].split('·').includes(name) ? `${days[date]}·${name}` : name;
  }
  return days;
}

export function createHolidayService({env, fetchJson, file = null, now = () => Date.now(), log = console}) {
  const cache = new Map(); // 해 → {time, days, promise}
  let saved = {};
  if (file) {
    try { saved = JSON.parse(readFileSync(file, 'utf8')); } catch { saved = {}; }
  }

  const key = () => {
    const raw = (env.KASI_API_KEY || env.KMA_API_KEY || '').trim();
    try { return decodeURIComponent(raw); } catch { return raw; }
  };

  function save(year, days) {
    saved[year] = days;
    if (!file) return;
    try {
      mkdirSync(dirname(file), {recursive: true});
      writeFileSync(file, JSON.stringify(saved));
    } catch (error) {
      log.error?.(`공휴일 저장 실패: ${error.code || error.name}`);
    }
  }

  async function load(year) {
    const url = new URL(URL_BASE);
    url.search = new URLSearchParams({ServiceKey: key(), solYear: String(year), numOfRows: '100', _type: 'json'});
    const days = parseHolidays(await fetchJson(url));
    save(year, days);
    return days;
  }

  // 그 해 공휴일 {날짜: 이름}. 기다리게 하지 않으려고 받는 중에는 저장해 둔 값이 있으면 그것부터.
  async function year(y) {
    if (!key()) return saved[y] || {};
    const entry = cache.get(y);
    const fresh = entry && now() - entry.time < (entry.failed ? RETRY_MS : FRESH_MS);
    if (fresh) return entry.days ?? entry.promise;
    const promise = load(y).then(days => {
      cache.set(y, {time: now(), days});
      return days;
    }, error => {
      // 키·주소가 섞이지 않게 원인 종류만 남김
      log.error?.(`공휴일 받기 실패 (${y}): ${error instanceof SyntaxError ? '응답 형식(활용 승인 확인)' : error.status || error.message?.slice(0, 40)}`);
      const days = saved[y] || {};
      cache.set(y, {time: now(), days, failed: true});
      return days;
    });
    cache.set(y, {time: now(), promise, days: entry?.days ?? saved[y]});
    return entry?.days ?? saved[y] ?? promise;
  }

  // 날짜 범위(포함)의 공휴일
  async function between(from, to) {
    const years = [];
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) years.push(y);
    const maps = await Promise.all(years.map(year));
    const result = {};
    for (const map of maps) for (const [date, name] of Object.entries(map)) if (date >= from && date <= to) result[date] = name;
    return result;
  }

  return {year, between};
}
