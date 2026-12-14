// 빠른 환승: 지하철에서 지하철로 갈아탈 때 몇 번째 칸·몇 번째 문에서 내리면 가장 가까운지.
// 자료는 서울교통공사 환승정보 표(fast-transfer-data.mjs, 외부 호출 없음). 표의 방면은 '그 열차가 가는 쪽 다음 역'이라
// 경로의 '내리기 바로 앞 역'(= 반대쪽)과 '갈아탄 뒤 다음 역'으로 맞춥니다.
// 틀린 칸을 알려 주느니 안 알려 주는 쪽: 하나로 정해지지 않으면 null.
import {FAST_TRANSFER_ROWS} from './fast-transfer-data.mjs';

const WALK = 3;
const SUBWAY = 1;

// '총신대입구(이수)' → '총신대입구', '서울역' → '서울' (표와 경로 양쪽을 같은 방식으로 줄여 비교)
export const stationKey = name => String(name || '').replace(/\([^)]*\)/g, '').replace(/\s+/g, '').replace(/(?<=.{2})역$/, '');

// 경로의 노선 이름 → 표의 호선 표기. '인천 1호선'처럼 숫자가 겹치는 노선이 있어 이름 있는 노선을 먼저 봅니다.
const NAMED = [
  [/인천\s*1/, '인천선'], [/인천\s*2/, '인천2'], [/신분당/, '신분당선'], [/수인|분당/, '수인분당선'], [/경의|중앙/, '경의선'],
  [/공항/, '공항철도'], [/경춘/, '경춘선'], [/경강/, '경강선'], [/서해/, '서해선'], [/신림/, '신림선'],
  [/우이/, '우이신설경전철'], [/의정부/, '의정부경전철'],
];
export function lineKey(name) {
  const value = String(name || '');
  return NAMED.find(([pattern]) => pattern.test(value))?.[1] || value.match(/(\d)\s*호선/)?.[1] || null;
}

const number = value => (/^\d+$/.test(value) ? Number(value) : null);

function build(rows) {
  const byPlace = new Map(); // 역|호선|갈아탈 열차가 가는 쪽 → 후보들
  const lineOfCode = new Map(); // 역 코드 → 호선 (환승역만)
  const linesOfPrefix = new Map(); // 역 코드 앞 두 자리 → 호선들 (환승역이 아닌 옆 역의 호선을 어림)
  for (const row of rows) {
    const [station, code, line, toward, car, door, endCode, boardToward, boardCar, boardDoor, seconds] = row.split('|');
    lineOfCode.set(code, line);
    const prefix = code.slice(0, 2);
    if (!linesOfPrefix.has(prefix)) linesOfPrefix.set(prefix, new Set());
    linesOfPrefix.get(prefix).add(line);
    const key = `${stationKey(station)}|${line}|${stationKey(boardToward)}`;
    if (!byPlace.has(key)) byPlace.set(key, []);
    byPlace.get(key).push({toward: stationKey(toward), car, door, endCode, boardCar, boardDoor, seconds: Number(seconds)});
  }
  // 갈아탈 쪽 다음 역 코드가 그 호선의 것일 수 있는지
  const couldBe = (code, line) => (lineOfCode.has(code) ? lineOfCode.get(code) === line : Boolean(linesOfPrefix.get(code.slice(0, 2))?.has(line)));
  return {byPlace, couldBe};
}

export function createFastTransfer(rows = FAST_TRANSFER_ROWS) {
  const {byPlace, couldBe} = build(rows);

  // station: 내리는 역, line: 타고 온 노선, previous: 내리기 바로 앞 역, next: 갈아탄 뒤 다음 역, nextLine: 갈아탈 노선
  // → {car, door, boardCar, boardDoor, seconds} | null  (door·boardCar·boardDoor는 표에 없으면 null)
  function find({station, line, previous, next, nextLine}) {
    const from = lineKey(line);
    const to = lineKey(nextLine);
    if (!from || !to || !station || !next) return null;
    const back = stationKey(previous);
    const found = (byPlace.get(`${stationKey(station)}|${from}|${stationKey(next)}`) || [])
      .filter(row => couldBe(row.endCode, to)) // 같은 이름의 옆 역이 다른 노선에도 있는 역(청량리·왕십리 등)
      .filter(row => !back || row.toward !== back); // 타고 온 쪽으로 가는 열차의 위치는 뺌
    if (!found.length || new Set(found.map(row => `${row.car}-${row.door}`)).size !== 1) return null;
    const [row] = found;
    const car = number(row.car);
    if (car === null) return null; // 'All' = 어느 칸에서 내려도 같음(같은 승강장 환승)
    const door = number(row.door);
    return {
      car,
      door: door >= 1 && door <= 4 ? door : null,
      boardCar: number(row.boardCar),
      boardDoor: number(row.boardDoor) >= 1 && number(row.boardDoor) <= 4 ? number(row.boardDoor) : null,
      seconds: row.seconds,
    };
  }

  // 경로의 구간들(summarizeRoutes의 segments)에서 지하철 → 지하철 환승마다 내리는 구간에 quick을 붙임
  function mark(segments) {
    segments.forEach((segment, index) => {
      if (segment.type !== SUBWAY) return;
      const next = segments.slice(index + 1).find(other => other.type !== WALK);
      if (!next || next.type !== SUBWAY) return;
      const names = list => (list || []).map(stop => stop.stationName).filter(Boolean);
      const mine = names(segment.stations);
      const theirs = names(next.stations);
      if (mine.length < 2 || theirs.length < 2) return;
      const quick = find({station: segment.end || mine.at(-1), line: segment.lines[0], previous: mine.at(-2), next: theirs[1], nextLine: next.lines[0]});
      if (quick) segment.quick = quick;
    });
    return segments;
  }

  return {find, mark};
}

const shared = createFastTransfer();
export const findFastTransfer = shared.find;
export const markFastTransfers = shared.mark;

// "4-3" (4번째 칸 3번째 문), 문을 모르면 "4번째 칸"
export const quickLabel = quick => (quick.door ? `${quick.car}-${quick.door}` : `${quick.car}번째 칸`);
