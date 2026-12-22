// 지하철 도착정보의 빈자리를 열차 위치로 채웁니다 (2026-12-23).
// 도착정보 API는 역마다 방향별로 두 대(1호선 등은 행선지·급행별로 둘)만 주는데, 이미 떠난 열차('시청 출발')가 그 자리를 차지하면
// 탈 수 있는 열차가 한 대만 남음(출근 알림에 '전역 도착' 하나만 나온 적이 있음). 같은 키의 열차 위치 API(realtimePosition)에서
// 이 역 쪽으로 오고 있는 다음 열차를 찾아 붙입니다. 확실하지 않은 열차는 붙이지 않습니다.
//
// 역 번호로 남은 정거장 수를 셈: statnId 끝 세 자리가 노선을 따라 이어지고, 갈라지는 가지는 앞에 80이 붙음
//   (1호선 구로 1001000141 → 가산디지털단지 1001080142, 5호선 강동 1005000548 → 둔촌동 1005080549).
//   끝 세 자리의 차이가 도착정보의 남은 정거장 수와 같음을 1~9호선에서 확인.

const BRANCH_AFTER = {1001: 141, 1005: 548};        // 가지가 갈라지는 역
const LOOP = {line: '1002', first: 201, size: 43, end: 211}; // 2호선 순환(시청 201 ~ 충정로 243). 성수(211)에서 끝나는 열차가 섞여 있음
const AWAY_MAX = 15;
const OLD_MS = 4 * 60000; // 이보다 오래된 위치는 안 씀 (종점에서 쉬는 열차 등)

// 도착까지 걸리는 시간(초). 2026-12-23 출근 시간 20분 동안 1·3·5·7호선 열차를 따라가며 잰 값의 가운데보다 조금 이른 쪽(늦게 알려 주면 놓치므로).
// 한 정거장 2분쯤(1호선 2분 20초쯤). 상태: 0 진입, 1 도착, 2 출발(다음 역으로 가는 중), 3 전역 출발(아직 그 역에 못 옴)
const PER_STATION = line => (line === '1001' ? 130 : 110);
const BY_STATUS = {0: 15, 2: -60, 3: 40};
export const secondsAway = (train, line) => train.away * PER_STATION(line) + (BY_STATUS[train.status] || 0);

const parts = id => { const m = /^(\d{4})(\d{3})(\d{3})$/.exec(String(id || '')); return m ? {line: m[1], branch: m[2] !== '000', n: Number(m[3]), odd: !['000', '080'].includes(m[2])} : null; };
export const trainNumber = value => String(value || '').replace(/\D/g, '').replace(/^0+/, '');

// 도착정보에서 이 역과 다음 역(타고 갈 쪽)의 번호를 찾음. 같은 방향 열차가 한 대도 없으면 반대 방향 열차의 '온 역'으로
export function stationIds(rows, sameWay) {
  const same = rows.find(row => sameWay(row) && row.statnId && row.statnTid);
  if (same) return {station: same.statnId, next: same.statnTid};
  const other = rows.find(row => !sameWay(row) && row.statnId && row.statnFid);
  return other ? {station: other.statnId, next: other.statnFid} : null;
}

// 이 역에 서는 열차 가운데 아직 안 온 것: 가까운 순 [{away, number, name, destination, sourceTime, status}]
export function comingTrains(positions, {station, next}, now) {
  const here = parts(station);
  const ahead = parts(next);
  if (!here || !ahead || here.odd || ahead.odd || here.n === ahead.n) return [];
  const loop = here.line === LOOP.line;
  if (loop && [here, ahead].some(p => p.branch || p.n < LOOP.first || p.n >= LOOP.first + LOOP.size)) return [];
  let way = Math.sign(ahead.n - here.n);
  if (loop && Math.abs(ahead.n - here.n) > 1) way = -way; // 충정로 ↔ 시청
  const junction = BRANCH_AFTER[here.line];
  // 갈라진 뒤의 본선 역과 가지 역 사이를 오가는 열차는 없음
  const apart = (a, b) => a.branch !== b.branch && !(a.branch ? b.n <= junction : a.n <= junction);

  return positions.flatMap(train => {
    const at = parts(train.statnId);
    const to = parts(train.statnTid);
    const made = Date.parse(String(train.recptnDt || '').replace(' ', 'T') + '+09:00');
    if (!at || at.odd || at.line !== here.line || !Number.isFinite(made) || now - made > OLD_MS) return [];
    if (String(train.directAt) !== '0') return []; // 급행·특급은 이 역에 서는지 알 수 없음
    let away;
    if (loop) {
      if (at.branch || at.n < LOOP.first || at.n >= LOOP.first + LOOP.size || /지선|까치산|신설동/.test(train.statnTnm)) return [];
      if ((String(train.updnLine) === '0' ? 1 : -1) !== way) return [];
      const steps = (from, target) => (((target - from) * way) % LOOP.size + LOOP.size) % LOOP.size;
      away = steps(at.n, here.n);
      const toEnd = steps(at.n, LOOP.end);
      if (toEnd > 0 && toEnd <= away) return []; // 성수에서 끝날 수 있는 열차
    } else {
      if (!to || to.odd || apart(at, here) || apart(here, to) || apart(at, to)) return [];
      away = (here.n - at.n) * way;
      if ((to.n - here.n) * way <= 0) return []; // 이 역까지 안 오거나 반대로 가는 열차
    }
    if (away < 1 || away > AWAY_MAX) return [];
    return [{away, number: trainNumber(train.trainNo), name: String(train.statnNm || '').replace(/\(.*$/, ''), destination: train.statnTnm || '', sourceTime: train.recptnDt, status: String(train.trainSttus)}];
  }).sort((a, b) => a.away - b.away);
}
