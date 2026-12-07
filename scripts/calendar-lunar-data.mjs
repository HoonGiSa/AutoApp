import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

// 캘린더 음력표 만들기 (한 번만 실행, 결과 파일은 저장소에 넣음): node scripts/calendar-lunar-data.mjs [시작 해] [끝 해]
// 한국천문연구원 음양력 정보(공공데이터포털, .env의 KMA_API_KEY와 같은 인증키)에 음력 달마다 한 번씩 물어
// 그 달의 첫날(양력)과 날 수(29·30)를 모아 modules/calendar/lunar-data.mjs로 씁니다. 천문연구원은 2050년까지 알려줍니다.
// 한국 음력은 중국 음력과 몇 해 다르므로(시간대 차이) 공식 자료를 씁니다.

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT = `${ROOT}modules/calendar/lunar-data.mjs`;
const [from = 1990, to = 2050] = process.argv.slice(2).map(Number);

function readKey() {
  const line = readFileSync(`${ROOT}.env`, 'utf8').split(/\r?\n/).find(l => l.startsWith('KMA_API_KEY='));
  if (!line) throw new Error('.env에 KMA_API_KEY가 없어요.');
  const key = line.slice('KMA_API_KEY='.length).trim();
  try { return decodeURIComponent(key); } catch { return key; }
}
const key = readKey();

async function ask(operation, params) {
  const url = new URL(`LrsrCldInfoService/${operation}`, 'https://apis.data.go.kr/B090041/openapi/service/');
  url.search = new URLSearchParams({ServiceKey: key, _type: 'json', ...params});
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url);
      const item = (await response.json())?.response?.body?.items?.item;
      if (!item) throw new Error(`자료 없음 (${operation} ${JSON.stringify(params)})`);
      return item;
    } catch (error) {
      if (attempt >= 4 || /자료 없음/.test(error.message)) throw new Error(error.message.split(key).join('KEY'));
      await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
    }
  }
}

const pad = n => String(n).padStart(2, '0');
const solarOf = item => `${item.solYear}-${pad(item.solMonth)}-${pad(item.solDay)}`;
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400e3).toISOString().slice(0, 10);

// 음력 from년 1월 1일의 양력 날짜에서 시작해, 달 첫날마다 물어 날 수만큼 건너뜀
let day = solarOf(await ask('getSolCalInfo', {lunYear: String(from), lunMonth: '01', lunDay: '01'}));
const years = new Map();
for (;;) {
  const [y, m, d] = day.split('-');
  // 천문연구원 자료는 양력 2050년까지라 그 뒤 달은 없음 → 거기서 끝
  const item = await ask('getLunCalInfo', {solYear: y, solMonth: m, solDay: d}).catch(error => (Number(y) > 2050 ? null : Promise.reject(error)));
  if (!item) break;
  const lunYear = Number(item.lunYear);
  if (lunYear > to) break;
  if (Number(item.lunDay) !== 1) throw new Error(`${day}가 음력 1일이 아니에요 (${item.lunMonth}.${item.lunDay})`);
  const leap = item.lunLeapmonth === '윤';
  if (!years.has(lunYear)) years.set(lunYear, {start: day, days: '', leap: 0});
  const year = years.get(lunYear);
  if (leap) year.leap = Number(item.lunMonth);
  year.days += Number(item.lunNday) === 30 ? '1' : '0';
  process.stdout.write(`\r${lunYear}.${item.lunMonth}${leap ? '(윤)' : ''}   `);
  day = addDays(day, Number(item.lunNday));
}

const rows = [...years].map(([year, {start, days, leap}]) => `  [${year}, '${start}', '${days}', ${leap}],`);
writeFileSync(OUT, `// 한국 음력표 (한국천문연구원 음양력 정보로 만듦: node scripts/calendar-lunar-data.mjs ${from} ${to}, 손으로 고치지 않음)
// [음력 해, 음력 1월 1일의 양력 날짜, 달마다 날 수(1 = 30일, 0 = 29일, 윤달은 그 달 바로 뒤), 윤달(없으면 0)]
export const LUNAR_YEARS = [
${rows.join('\n')}
];
`);
console.log(`\n${OUT} (${years.size}해)`);
