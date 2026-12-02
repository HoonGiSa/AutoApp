// 미세먼지·초미세먼지: 한국환경공단 에어코리아 (공공데이터포털)
//   측정소정보(MsrstnInfoInqireSvc/getMsrstnList): 측정소 이름과 위치 → 가장 가까운 측정소 고르기 (하루 캐시)
//   대기오염정보(ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty): 그 측정소의 실시간 농도
// 두 서비스 모두 공공데이터포털에서 활용 신청이 필요합니다 (인증키는 같은 키).

const STATIONS_URL = 'https://apis.data.go.kr/B552584/MsrstnInfoInqireSvc/getMsrstnList';
const MEASURE_URL = 'https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty';

// 환경부 통합 예보 등급 (㎍/㎥)
const GRADES = ['좋음', '보통', '나쁨', '매우나쁨'];
export function pmGrade(kind, value) {
  if (value === null) return null;
  const limits = kind === 'pm25' ? [15, 35, 75] : [30, 80, 150];
  const index = limits.findIndex(limit => value <= limit);
  return GRADES[index < 0 ? 3 : index];
}

const number = value => (value === undefined || value === null || value === '' || value === '-' ? null : Number.isFinite(Number(value)) ? Number(value) : null);

function itemsOf(data) {
  const header = data?.response?.header;
  if (!header || header.resultCode !== '00') throw new Error(`에어코리아 응답 오류 (코드 ${String(header?.resultCode ?? '').replace(/\D/g, '') || '미상'})`);
  const items = data.response.body?.items;
  return Array.isArray(items) ? items : Array.isArray(items?.item) ? items.item : [];
}

// 측정소 목록의 좌표: dmX·dmY 중 위도처럼 보이는 값(33~39)을 위도로 씁니다.
export function stationPoint(station) {
  const a = number(station.dmX);
  const b = number(station.dmY);
  if (a === null || b === null) return null;
  return a >= 32 && a <= 39.5 ? {lat: a, lon: b} : {lat: b, lon: a};
}

export function nearestStation(stations, lat, lon) {
  let best = null;
  let bestDistance = Infinity;
  for (const station of stations) {
    const point = stationPoint(station);
    if (!point) continue;
    const distance = (point.lat - lat) ** 2 + ((point.lon - lon) * Math.cos(lat * Math.PI / 180)) ** 2;
    if (distance < bestDistance) {
      best = station;
      bestDistance = distance;
    }
  }
  return best;
}

export function createAirService({fetchJson, now = () => Date.now()}) {
  let stations = null; // {time, promise}
  const cache = new Map();

  async function loadStations(key) {
    if (stations && now() - stations.time < 86400e3) return stations.promise;
    const url = new URL(STATIONS_URL);
    url.search = new URLSearchParams({serviceKey: key, returnType: 'json', numOfRows: '1000', pageNo: '1'});
    const promise = fetchJson(url).then(itemsOf);
    promise.catch(() => { stations = null; });
    stations = {time: now(), promise};
    return promise;
  }

  async function measure(key, lat, lon) {
    const station = nearestStation(await loadStations(key), lat, lon);
    if (!station) throw new Error('no station');
    const id = station.stationName;
    const previous = cache.get(id);
    if (previous && now() - previous.time < 20 * 60 * 1000) return previous.promise;
    const url = new URL(MEASURE_URL);
    url.search = new URLSearchParams({serviceKey: key, returnType: 'json', numOfRows: '1', pageNo: '1', stationName: id, dataTerm: 'DAILY', ver: '1.3'});
    const promise = fetchJson(url).then(itemsOf).then(([item]) => {
      if (!item) throw new Error('no data');
      const pm10 = number(item.pm10Value);
      const pm25 = number(item.pm25Value);
      return {station: id, pm10, pm10Grade: pmGrade('pm10', pm10), pm25, pm25Grade: pmGrade('pm25', pm25), measuredAt: item.dataTime || null};
    });
    promise.catch(() => cache.delete(id));
    if (cache.size >= 300) cache.delete(cache.keys().next().value);
    cache.set(id, {time: now(), promise});
    return promise;
  }

  return {measure};
}
