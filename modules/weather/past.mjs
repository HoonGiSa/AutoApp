import {ApiError} from '../../core/errors.mjs';

// 지난 날씨: 기상청_지상(종관, ASOS) 일자료 조회서비스 (공공데이터포털 활용 신청 필요, 키는 KMA_API_KEY 그대로)
//   GET https://apis.data.go.kr/1360000/AsosDalyInfoService/getWthrDataList
//     ?dataCd=ASOS&dateCd=DAY&startDt=YYYYMMDD&endDt=YYYYMMDD&stnIds=<관측소>&dataType=JSON
//   실제로 잰 값(예보 아님). 하루 단위 자료는 다음 날 확정이라 '어제'까지만. 위치는 가장 가까운 관측소(약 100곳).
// 날씨 화면은 쓰지 않고, 하루(AI 비서)의 weather_past 도구만 씁니다.

const URL_BASE = 'https://apis.data.go.kr/1360000/AsosDalyInfoService/getWthrDataList';
const CACHE_MS = 3 * 60 * 60 * 1000; // 지난 날 값은 거의 안 바뀜
const CACHE_LIMIT = 200;
export const PAST_DAYS_MAX = 31;

// 종관기상관측(ASOS) 지점: [번호, 이름, 위도, 경도]
export const STATIONS = [
  [90, '속초', 38.2509, 128.5647], [93, '북춘천', 37.9474, 127.7544], [95, '철원', 38.1479, 127.3042], [98, '동두천', 37.9019, 127.0607],
  [99, '파주', 37.8859, 126.7665], [100, '대관령', 37.6771, 128.7183], [101, '춘천', 37.9026, 127.7357], [102, '백령도', 37.9661, 124.6305],
  [104, '북강릉', 37.8046, 128.8554], [105, '강릉', 37.7515, 128.891], [106, '동해', 37.5071, 129.1243], [108, '서울', 37.5714, 126.9658],
  [112, '인천', 37.4776, 126.6244], [114, '원주', 37.3376, 127.9466], [115, '울릉도', 37.4813, 130.8986], [119, '수원', 37.2723, 126.9853],
  [121, '영월', 37.1813, 128.4574], [127, '충주', 36.9705, 127.9525], [129, '서산', 36.7766, 126.4939], [130, '울진', 36.9918, 129.4128],
  [131, '청주', 36.6392, 127.4407], [133, '대전', 36.372, 127.3721], [135, '추풍령', 36.2202, 127.9946], [136, '안동', 36.5729, 128.7073],
  [137, '상주', 36.4084, 128.1574], [138, '포항', 36.032, 129.38], [140, '군산', 36.0053, 126.7614], [143, '대구', 35.878, 128.653],
  [146, '전주', 35.8408, 127.1172], [152, '울산', 35.5601, 129.32], [155, '창원', 35.1702, 128.5728], [156, '광주', 35.1729, 126.8916],
  [159, '부산', 35.1047, 129.032], [162, '통영', 34.8455, 128.4356], [165, '목포', 34.8169, 126.3812], [168, '여수', 34.7393, 127.7406],
  [169, '흑산도', 34.6872, 125.451], [170, '완도', 34.3959, 126.7018], [172, '고창', 35.3483, 126.599], [174, '순천', 35.0204, 127.3694],
  [184, '제주', 33.5141, 126.5297], [185, '고산', 33.2938, 126.1628], [188, '성산', 33.3868, 126.8802], [189, '서귀포', 33.2462, 126.5653],
  [192, '진주', 35.1638, 128.04], [201, '강화', 37.7074, 126.4463], [202, '양평', 37.4886, 127.4945], [203, '이천', 37.264, 127.4842],
  [211, '인제', 38.0599, 128.1671], [212, '홍천', 37.6836, 127.8804], [221, '제천', 37.1593, 128.1943], [226, '보은', 36.4876, 127.7341],
  [232, '천안', 36.7624, 127.2927], [235, '보령', 36.3272, 126.5574], [236, '부여', 36.2724, 126.9208], [238, '금산', 36.1056, 127.4818],
  [243, '부안', 35.7295, 126.7166], [244, '임실', 35.6122, 127.2856], [245, '정읍', 35.5632, 126.8662], [247, '남원', 35.4213, 127.3965],
  [248, '장수', 35.657, 127.5203], [260, '장흥', 34.6888, 126.9195], [261, '해남', 34.5534, 126.5692], [262, '고흥', 34.6183, 127.2757],
  [272, '영주', 36.8718, 128.517], [273, '문경', 36.6273, 128.1488], [277, '영덕', 36.5333, 129.4093], [278, '의성', 36.3561, 128.6886],
  [279, '구미', 36.1306, 128.3206], [281, '영천', 35.9774, 128.9514], [284, '거창', 35.6674, 127.9099], [285, '합천', 35.565, 128.1699],
  [288, '밀양', 35.4915, 128.7441], [289, '산청', 35.413, 127.8791], [294, '거제', 34.8882, 128.6046], [295, '남해', 34.8166, 127.9264],
];

// 가장 가까운 관측소 (위경도 차이로 충분: 관측소끼리 수십 km 떨어짐)
export function nearestStation(lat, lon) {
  let best = null;
  let bestDistance = Infinity;
  const k = Math.cos((lat * Math.PI) / 180);
  for (const [id, name, sLat, sLon] of STATIONS) {
    const distance = (sLat - lat) ** 2 + ((sLon - lon) * k) ** 2;
    if (distance < bestDistance) { bestDistance = distance; best = {id, name, km: Math.round(Math.sqrt(distance) * 111)}; }
  }
  return best;
}

// 한국 날짜 (YYYY-MM-DD), 며칠 앞뒤로
export const kstDate = (time, addDays = 0) => new Date(time + 9 * 3600e3 + addDays * 86400e3).toISOString().slice(0, 10);

const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const hhmm = value => (/^\d{4}$/.test(value || '') ? `${value.slice(0, 2)}:${value.slice(2)}` : null);

// 일기 현상 문구(iscs, 예: "-{비}-{비}{강도0}0300-0540.")에서 현상 이름만
export function phenomena(iscs) {
  return [...new Set([...String(iscs || '').matchAll(/\{([^}0-9]+)\}/g)].map(m => m[1]).filter(name => !/강도/.test(name)))];
}

// 하루치 관측값 → 하루가 읽기 좋은 짧은 객체 (빈 값은 뺌)
export function summarizeDay(item) {
  const day = {
    date: item.tm,
    avgTemp: num(item.avgTa),
    minTemp: num(item.minTa), minAt: hhmm(item.minTaHrmt),
    maxTemp: num(item.maxTa), maxAt: hhmm(item.maxTaHrmt),
    rainMm: num(item.sumRn) ?? 0,
    rainHours: num(item.sumRnDur),
    newSnowCm: num(item.ddMefs),
    snowDepthCm: num(item.ddMes),
    humidity: num(item.avgRhm),
    windAvg: num(item.avgWs), windMax: num(item.maxInsWs),
    cloud: num(item.avgTca), // 0~10
    sunHours: num(item.sumSsHr),
    weather: phenomena(item.iscs),
  };
  return Object.fromEntries(Object.entries(day).filter(([, v]) => v !== null && !(Array.isArray(v) && !v.length)));
}

export function createPastService({fetchJson, now = () => Date.now()}) {
  const cache = new Map();

  async function load(key, station, start, end) {
    const url = new URL(URL_BASE);
    url.search = new URLSearchParams({serviceKey: key, pageNo: '1', numOfRows: String(PAST_DAYS_MAX), dataType: 'JSON', dataCd: 'ASOS', dateCd: 'DAY',
      startDt: start.replaceAll('-', ''), endDt: end.replaceAll('-', ''), stnIds: String(station)}).toString();
    let data;
    try {
      data = await fetchJson(url);
    } catch (error) {
      // 키가 이 서비스에 등록 전이면 XML이 와서 JSON을 못 읽음. 주소에 키가 있으므로 원본은 담지 않음.
      throw new ApiError(502, error instanceof ApiError ? '기상청 관측 자료 서비스가 응답하지 않았어요.' : '기상청 지상관측(ASOS) 일자료 서비스 활용 승인을 확인하세요.');
    }
    const header = data?.response?.header;
    if (header?.resultCode && header.resultCode !== '00') {
      if (header.resultCode === '03') return [];
      throw new ApiError(502, `기상청 관측 자료 응답 오류 (코드 ${String(header.resultCode).replace(/\D/g, '')})`);
    }
    const items = data?.response?.body?.items?.item;
    return (Array.isArray(items) ? items : items ? [items] : []).map(summarizeDay);
  }

  // 관측소·기간별 지난 날씨 (어제까지, 최대 31일). 받는 중인 요청도 캐시해서 미리 받기와 질문이 겹쳐도 한 번만 부름.
  function days(key, station, start, end) {
    const id = `${station}|${start}|${end}`;
    const previous = cache.get(id);
    if (previous && now() - previous.time < CACHE_MS) return previous.promise;
    const promise = load(key, station, start, end);
    promise.catch(() => cache.delete(id));
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cache.set(id, {time: now(), promise});
    return promise;
  }

  return {days};
}
