// 승차 지점의 실시간 도착정보: 서울 지하철, 서울 버스, 경기 버스, 인천 버스.
// 1) arrivalTargets: ODsay 경로 구간에서 조회 대상을 만듭니다.
// 2) parse*: 각 기관 응답에서 같은 노선·같은 방향의 도착정보만 골라냅니다.
//    지하철은 이미 떠난 열차가 자리를 차지해 두 대가 안 되면 열차 위치로 다음 열차를 채웁니다 (train-positions.mjs).
// 3) createArrivalService: 키 확인, 30초 캐시, 오류 정리를 맡습니다.

import {comingTrains, secondsAway, stationIds, trainNumber} from './train-positions.mjs';

const array = v => (v == null ? [] : Array.isArray(v) ? v : [v]);
const number = v => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);
const normalize = v => String(v || '').replace(/\([^)]*\)/g, '').replace(/\s/g, '');

// 기관마다 '서울역'과 '서울'처럼 표기가 다릅니다.
// 모든 역명에서 '역'을 지우면 다른 역과 헷갈리므로, 알려진 별칭만 명시적으로 맞춥니다.
const stationName = v => {
  const name = normalize(v);
  return name === '서울역' ? '서울' : name;
};
// '서동탄행 - 서울방면' → '서울'
const nextStationName = v => stationName(normalize(String(v || '').split(/\s*-\s*/).at(-1)).replace(/방면$/, ''));

const SUBWAY = 1;
const SEOUL_CITY_CODE = 1000;
// ODsay 버스 데이터 제공 기관(BIS 코드, ODsay 레퍼런스 '코드정의'): 4 서울, 10 서울마을버스, 2 경기도, 9 경기마을버스.
// 마을버스도 같은 서울·경기 도착정보 API에 있습니다. (2026-12-07 전엔 서울을 10만 봐서 일반 서울 버스가 '연결 안 함'으로 나왔음)
const SEOUL_BUS_PROVIDERS = [4, 10];
const GYEONGGI_BUS_PROVIDERS = [2, 9];
const INCHEON_BUS_PROVIDERS = [6];
const CACHE_MS = 30000;
const CACHE_LIMIT = 300;
const STALE_MS = 120000;
const GHOST_MS = 5 * 60000; // 이만큼 넘게 지난 기록은 보여 주지 않음

export function arrivalTargets(segment) {
  return (segment.lane || []).map(lane => {
    const common = {label: lane.name || lane.busNo, station: segment.startName, destination: segment.endName};
    if (segment.trafficType === SUBWAY) {
      // 수도권 1~9호선만 지원합니다. 서울 지하철 API의 노선 ID는 1001~1009입니다.
      const code = Number(lane.subwayCode);
      const supported = code >= 1 && code <= 9 && Number(lane.subwayCityCode) === SEOUL_CITY_CODE;
      return {
        ...common,
        provider: 'subway',
        lineId: supported ? String(1000 + code) : null,
        direction: Number(segment.wayCode),
        nextStation: segment.passStopList?.stations?.[1]?.stationName,
      };
    }
    // 버스는 정류장 위치가 아니라 노선 데이터 제공 기관을 기준으로 조회처를 정합니다.
    const providerCode = Number(lane.busProviderCode);
    return {
      ...common,
      provider: SEOUL_BUS_PROVIDERS.includes(providerCode) ? 'seoulBus'
        : GYEONGGI_BUS_PROVIDERS.includes(providerCode) ? 'gyeonggiBus'
          : INCHEON_BUS_PROVIDERS.includes(providerCode) ? 'incheonBus' : 'unsupported',
      routeId: String(lane.busLocalBlID || ''),
      stationId: String(segment.startLocalStationID || ''),
      arsId: String(segment.startArsID || '').replace(/-/g, ''),
    };
  });
}

const atStation = (row, target) => String(row.subwayId) === target.lineId && stationName(row.statnNm) === stationName(target.station);
const sameWay = (row, target) => Boolean(target.nextStation) && nextStationName(row.trainLineNm) === stationName(target.nextStation);

export function parseSubway(data, target) {
  const code = data.errorMessage?.code || data.RESULT?.CODE;
  if (code === 'INFO-200') return [];
  if (code && code !== 'INFO-000') throw new Error('지하철 서비스 인증·호출 한도 또는 응답 오류를 확인하세요.');
  if (!Array.isArray(data.realtimeArrivalList)) throw new Error('지하철 응답 형식을 확인하지 못했습니다.');

  // 같은 이름의 역이나 상행·하행 표시만 믿지 않고, 노선과 다음 역을 함께 비교합니다.
  // 지선 종착역과 급행 정차 여부는 탑승 전에 따로 확인해야 합니다.
  // arvlCd 2는 이미 출발한 열차입니다.
  return data.realtimeArrivalList
    .filter(r => atStation(r, target) && sameWay(r, target) && String(r.arvlCd) !== '2')
    .map(r => {
      const arrival = {
        message: r.arvlMsg2 || '도착시간 정보 없음',
        seconds: number(r.barvlDt) > 0 ? number(r.barvlDt) : null,
        destination: r.bstatnNm || r.trainLineNm,
        kind: r.btrainSttus || '열차',
        sourceTime: r.recptnDt || null,
        away: stationsAway(r),
        train: trainNumber(r.btrainNo),
        note: '같은 진행 방향의 열차입니다. 종착역·급행 정차 여부는 탑승 전 확인하세요.',
      };
      // 'N분 후'·'[N]번째 전역'처럼 시간이 흐르면 틀려지는 문구는 settle()이 지금 시각에 맞춰 다시 씀
      const place = /\(([^)]*)\)\s*$/.exec(arrival.message)?.[1] || '';
      if (arrival.seconds && /^\d+분/.test(arrival.message)) arrival.remake = {place};
      else if (arrival.seconds === null && arrival.away >= 1 && /^\[\d+\]번째 전역/.test(arrival.message)) {
        // 코레일 구간(1호선 등)은 시간을 안 주고 몇 정거장 전인지만 줌 → 정거장 수로 어림
        arrival.seconds = estimateMinutes(arrival.away, arrival.kind === '급행') * 60;
        arrival.remake = {place, away: arrival.away};
        arrival.note += ' 도착 시간은 정거장 수로 어림한 값이에요.';
      }
      return arrival;
    })
    // 가까운 열차부터. 기관은 '행선지·급행별 첫째·둘째' 순으로 줘서 11정거장 밖 급행이 4정거장 밖 일반보다 앞에 오기도 함
    // (2026-12-11 가산디지털단지 1호선에서 확인). 몇 정거장 전인지 모르는 것은 받은 순서대로 뒤에.
    .map((arrival, index) => ({arrival, index}))
    .sort((a, b) => (a.arrival.away ?? 999) - (b.arrival.away ?? 999) || a.index - b.index)
    .map(item => item.arrival);
}

// 보여 줄 두 대가 안 되면 열차 위치에서 그 뒤에 오는 열차를 찾아 채움. 못 찾으면 있는 것만 그대로
const SHOWN = 2;
async function fillSubway(arrivals, data, target, positionsOf, now) {
  if (arrivals.length >= SHOWN || arrivals.some(arrival => arrival.away === null)) return;
  const ids = stationIds((data.realtimeArrivalList || []).filter(row => atStation(row, target)), row => sameWay(row, target));
  if (!ids) return;
  const known = new Set(arrivals.map(arrival => arrival.train));
  const last = arrivals.at(-1)?.away ?? 0;
  const trains = comingTrains(await positionsOf(target.lineId), ids, now).filter(train => train.away > last && !known.has(train.number));
  for (const train of trains.slice(0, SHOWN - arrivals.length)) {
    const age = Math.max(0, (now - sourceMs(train.sourceTime)) / 1000);
    arrivals.push({
      message: '',
      seconds: Math.round(Math.max(secondsAway(train, target.lineId), train.away * 60 + age)), // 자료가 오래돼도 한 정거장에 1분보다 빠르게는 안 봄
      destination: train.destination,
      kind: '일반',
      sourceTime: train.sourceTime,
      away: train.away,
      train: train.number,
      remake: {place: train.name},
      note: '열차 위치로 어림한 시간이에요. 종착역은 탑승 전 확인하세요.',
    });
  }
}

// 이 역까지 몇 정거장 남았는지: ordkey = 방향 1자리 + 순서 1자리 + 남은 정거장 3자리 + 행선지 + 급행 여부. 못 읽으면 null
function stationsAway(row) {
  const match = /^\d{2}(\d{3})/.exec(String(row.ordkey || ''));
  return match ? Number(match[1]) : null;
}

// 시간 없이 '[N]번째 전역'만 주는 구간의 어림(분). 2026-12-11 25분 동안 잰 값(가산디지털단지·시청 1호선):
// 일반은 정거장마다 2.5분쯤(4정거장 전 → 7~10분 뒤), 급행은 정차역이 적어 정거장마다 2분쯤. 늦게 잡으면 놓치므로 범위의 앞쪽으로.
const estimateMinutes = (away, express) => Math.max(1, Math.floor(express ? away * 2 - 2 : away * 2.5 - 1.5));

export function parseSeoulBus(data, target) {
  if (String(data.msgHeader?.headerCd) !== '0') throw new Error('서울 버스 서비스 인증·호출 한도 또는 응답 오류를 확인하세요.');
  const matches = array(data.msgBody?.itemList)
    .filter(r => String(r.busRouteId) === target.routeId && String(r.arsId).replace(/-/g, '') === target.arsId);
  if (matches.length > 1) throw new Error('같은 정류장의 운행 방향을 확정할 수 없습니다.');
  // 기관 문구('곧 도착'·'3분12초후[2번째 전]') 대신 남은 초(traTime)로 직접 씀: '곧 도착'이 3분 남았을 때도 나옴(2026-12-11 측정, 실제로는 2~4분 뒤 도착)
  return matches.flatMap(r => [1, 2].flatMap(i => {
    const message = r['arrmsg' + i];
    if (!message) return [];
    const seconds = number(r['traTime' + i]);
    const stops = /\[(\d+)번째 전\]/.exec(message)?.[1];
    const running = seconds > 0 && /후|곧/.test(message);
    return [{
      message: running ? `${seconds < 60 ? '곧 도착' : `약 ${Math.floor(seconds / 60)}분 후`}${stops ? ` · ${stops}정류장 전` : ''}` : message,
      seconds: running ? seconds : null,
      destination: r.adirection || '',
      sourceTime: null,
    }];
  }));
}

export function parseGyeonggiBus(data, target) {
  const root = data.response || data;
  const resultCode = String(root.msgHeader?.resultCode);
  if (resultCode === '4') return []; // 결과 없음
  if (resultCode !== '0') throw new Error('경기 버스 서비스 인증·호출 한도 또는 응답 오류를 확인하세요.');

  const matches = array(root.msgBody?.busArrivalList)
    .filter(r => String(r.routeId) === target.routeId && String(r.stationId) === target.stationId);
  if (matches.length > 1) throw new Error('동일 정류장에 양방향 차량이 있어 정류소 순번 확인이 필요합니다.');

  const sourceTime = root.msgHeader?.queryTime || null;
  return matches.flatMap(r => {
    if (r.flag === 'STOP' || r.flag === 'WAIT') {
      return [{message: r.flag === 'STOP' ? '운행 종료' : '회차지 대기', seconds: null, destination: r.routeDestName || '', sourceTime}];
    }
    return [1, 2].flatMap(i => {
      const sec = number(r['predictTimeSec' + i]);
      const min = number(r['predictTime' + i]);
      const seconds = sec > 0 ? sec : min > 0 ? min * 60 : null;
      if (seconds === null) return [];
      const stops = number(r['locationNo' + i]);
      return [{
        message: `약 ${Math.ceil(seconds / 60)}분 후${stops !== null ? ' · ' + stops + '정류장 전' : ''}`,
        seconds,
        destination: r.routeDestName || '',
        sourceTime,
      }];
    });
  });
}

// 인천 버스(data.go.kr '인천광역시_도착정보 조회')는 XML만 줍니다. 태그 이름이 정해져 있어 작은 파서로 읽습니다.
// 버스 한 대가 itemList 하나: ARRIVALESTIMATETIME(도착까지 초), REST_STOP_COUNT(몇 정류장 전), LASTBUSYN(1 막차).
const xmlValue = (xml, tag) => {
  const value = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];
  return value == null ? null : value.trim();
};

export function parseIncheonBus(xml, target) {
  const error = () => new Error('인천 버스 서비스 인증·호출 한도 또는 응답 오류를 확인하세요.');
  // 공공데이터포털 게이트웨이 오류(키·승인·기관 서버 실패)는 cmmMsgHeader로 옴
  if (/<cmmMsgHeader>/.test(xml)) throw error();
  const items = [...xml.matchAll(/<itemList>([\s\S]*?)<\/itemList>/g)].map(m => m[1]);
  if (!items.length) {
    // 활용가이드 1.1: 정상 resultCode 0 '정상적으로 처리되었습니다.'(오는 버스가 없으면 목록만 빔), 1은 APPLICATION_ERROR.
    // 데이터 없음(공공데이터포털 표준 03, 4)도 빈 결과
    const code = xmlValue(xml, 'resultCode');
    if (['0', '00', '3', '03', '4', '04'].includes(code)) return [];
    throw error();
  }
  return items
    .filter(item => xmlValue(item, 'ROUTEID') === target.routeId && xmlValue(item, 'BSTOPID') === target.stationId)
    .map(item => ({seconds: number(xmlValue(item, 'ARRIVALESTIMATETIME')), stops: number(xmlValue(item, 'REST_STOP_COUNT')), last: xmlValue(item, 'LASTBUSYN') === '1'}))
    .filter(bus => bus.seconds !== null)
    .sort((a, b) => a.seconds - b.seconds)
    .slice(0, 2)
    .map(bus => ({
      message: `${bus.seconds < 60 ? '곧 도착' : `약 ${Math.ceil(bus.seconds / 60)}분 후`}${bus.stops !== null ? ' · ' + bus.stops + '정류장 전' : ''}${bus.last ? ' · 막차' : ''}`,
      seconds: bus.seconds,
      destination: '',
      sourceTime: null,
    }));
}

const KEY_NAMES = {subway: 'SEOUL_SUBWAY_API_KEY', seoulBus: 'SEOUL_BUS_API_KEY', gyeonggiBus: 'GYEONGGI_BUS_API_KEY', incheonBus: 'INCHEON_BUS_API_KEY'};

function requestFor(target, secret) {
  if (target.provider === 'subway') {
    return {
      url: new URL(`http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(secret)}/json/realtimeStationArrival/0/100/${encodeURIComponent(target.station)}`),
      parse: parseSubway,
    };
  }
  if (target.provider === 'seoulBus') {
    const url = new URL('http://ws.bus.go.kr/api/rest/stationinfo/getStationByUid');
    url.search = new URLSearchParams({serviceKey: secret, arsId: target.arsId, resultType: 'json'});
    return {url, parse: parseSeoulBus};
  }
  if (target.provider === 'incheonBus') {
    // 정류소 + 노선을 지정하는 '버스도착정보항목조회'. 정류소·노선 ID는 ODsay가 주는 9자리 그대로
    const url = new URL('https://apis.data.go.kr/6280000/busArrivalService/getBusArrivalList');
    url.search = new URLSearchParams({serviceKey: secret, pageNo: '1', numOfRows: '10', bstopId: target.stationId, routeId: target.routeId});
    return {url, parse: parseIncheonBus, text: true};
  }
  const url = new URL('https://apis.data.go.kr/6410000/busarrivalservice/v2/getBusArrivalListv2');
  url.search = new URLSearchParams({serviceKey: secret, stationId: target.stationId, format: 'json'});
  return {url, parse: parseGyeonggiBus};
}

// 조회할 수 없는 대상이면 이유를 담은 결과를, 조회할 수 있으면 null을 돌려줍니다.
function unavailable(target, env) {
  const keyName = KEY_NAMES[target.provider];
  if (!keyName) return {status: 'unsupported', message: '이 지역의 실시간 서비스는 아직 연결하지 않았습니다.'};
  if (!env[keyName]) return {status: 'needs_setup', message: `${keyName} 설정이 필요합니다.`};
  if (target.provider === 'subway') {
    if (!target.lineId || !target.nextStation) return {status: 'unsupported', message: '이 노선의 실시간 방향 매칭은 아직 지원하지 않습니다.'};
    return null;
  }
  const validStop = target.provider === 'seoulBus' ? /^\d{5}$/.test(target.arsId) : /^\d+$/.test(target.stationId);
  if (!/^\d+$/.test(target.routeId) || !validStop) return {status: 'unsupported', message: '실시간 조회용 정류장·노선 식별자가 없습니다.'};
  return null;
}

// 기관 생성 시각이 2분 넘게 지난 정보는 stale로 표시합니다 (숨기지는 않습니다).
const sourceMs = s => (s ? Date.parse(s.replace(' ', 'T') + (/[Z+]|\+\d\d:\d\d$/.test(s) ? '' : '+09:00')) : NaN);

function markStale(arrivals, now) {
  for (const arrival of arrivals) {
    const time = sourceMs(arrival.sourceTime);
    arrival.stale = Number.isFinite(time) && now - time > STALE_MS;
    arrival.ghost = Number.isFinite(time) && now - time > GHOST_MS;
  }
  // 한참 지난 기록은 아예 뺌: 19분 전에 '도착'했다는 기록이 맨 앞에 남아 '이번 열차'로 보인 적이 있음(2026-12-11 시청 1호선)
  for (let index = arrivals.length - 1; index >= 0; index -= 1) {
    if (arrivals[index].ghost) arrivals.splice(index, 1);
    else delete arrivals[index].ghost;
  }
}

// 기관이 자료를 만든 뒤 흐른 시간만큼 남은 시간을 줄이고 문구를 다시 씀.
// 지하철 자료는 보통 40초~1분 전에 만들어진 것인데 그대로 보여 주면 열차가 표시보다 1분 반쯤 일찍 옴(2026-12-11 측정).
function settle(arrivals, now) {
  for (const arrival of arrivals) {
    const {remake} = arrival;
    delete arrival.remake;
    delete arrival.train;
    const made = sourceMs(arrival.sourceTime);
    // 정거장 수 어림은 받은 시각 기준으로 잰 값이라 그대로 둠
    if (arrival.seconds > 0 && !remake?.away && Number.isFinite(made) && now > made) arrival.seconds = Math.max(0, Math.round(arrival.seconds - (now - made) / 1000));
    if (!remake) continue;
    const place = remake.place ? ` (${remake.place})` : '';
    if (remake.away) arrival.message = `약 ${Math.max(1, Math.round(arrival.seconds / 60))}분 후 · ${remake.away}정거장 전${place}`;
    else arrival.message = arrival.seconds < 60 ? `곧 도착${place}` : `약 ${Math.floor(arrival.seconds / 60)}분 후${place}`;
  }
}

// XML을 주는 기관(인천 버스)용. 오류에는 키가 든 주소를 담지 않습니다.
async function fetchXml(url) {
  const response = await fetch(url, {signal: AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

export function createArrivalService({env = process.env, fetchJson, fetchText = fetchXml, now = () => Date.now()}) {
  const cache = new Map();
  const positions = new Map(); // 호선마다 열차 위치 (같은 때 여러 역이 물어도 한 번)

  function positionsOf(lineId) {
    const previous = positions.get(lineId);
    if (previous && now() - previous.time < CACHE_MS) return previous.promise;
    const line = encodeURIComponent(`${Number(lineId) - 1000}호선`);
    const promise = Promise.resolve(fetchJson(new URL(`http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(keyOf('subway'))}/json/realtimePosition/0/300/${line}`)))
      .then(data => array(data?.realtimePositionList));
    positions.set(lineId, {time: now(), promise});
    return promise;
  }

  function keyOf(provider) {
    const secret = env[KEY_NAMES[provider]];
    try {
      return decodeURIComponent(secret); // 공공데이터포털의 인코딩된 키도 받습니다.
    } catch {
      return secret;
    }
  }

  async function query(target) {
    const base = {...target, arrivals: [], queriedAt: null};
    try {
      const {url, parse, text} = requestFor(target, keyOf(target.provider));
      const data = await (text ? fetchText(url) : fetchJson(url));
      const arrivals = parse(data, target);
      markStale(arrivals, now());
      // 채우지 못해도(위치 API 오류 등) 받은 도착정보는 그대로 보여 줌
      if (target.provider === 'subway') await fillSubway(arrivals, data, target, positionsOf, now()).catch(() => {});
      settle(arrivals, now());
      return {
        ...base,
        status: arrivals.length ? 'ok' : 'empty',
        queriedAt: new Date(now()).toISOString(),
        arrivals,
        message: arrivals.length ? '' : '해당 노선·방향의 도착정보가 없습니다. 운행 종료 여부는 확인되지 않았습니다.',
      };
    } catch {
      // 오류 내용에는 인증키가 든 주소가 있을 수 있어서 일반 문구만 돌려줍니다.
      return {...base, status: 'error', message: '조회 실패: 서비스 승인·인증키·호출 한도·통신 상태를 확인하세요. 이전 도착시간은 표시하지 않습니다.'};
    }
  }

  async function get(target) {
    const reason = unavailable(target, env);
    if (reason) return {...target, arrivals: [], queriedAt: null, ...reason};

    // 같은 대상을 30초 안에 다시 물으면 같은 결과(진행 중인 요청 포함)를 돌려줍니다.
    const id = JSON.stringify(target);
    const previous = cache.get(id);
    if (previous && now() - previous.time < CACHE_MS) return previous.promise;
    const promise = query(target);
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cache.set(id, {time: now(), promise});
    return promise;
  }

  return {get};
}
