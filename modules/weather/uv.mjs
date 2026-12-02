// 자외선 지수: 기상청 생활기상지수 조회서비스(LivingWthrIdxServiceV4/getUVIdxV4)
// 지역은 행정구역코드(10자리)로 묻습니다. 위경도 → 시군구 코드는 카카오 좌표→행정구역 변환을 씁니다.
// 매일 06시·18시 발표, 3시간 간격(h0, h3, h6 …) 값이 옵니다. 공공데이터포털에서 활용 신청이 필요합니다.

// 생활기상지수 조회서비스는 버전마다 주소가 다릅니다: (4.0) = V5, (3.0) = V4. 새 버전부터 차례로 시도합니다.
const UV_URLS = [
  'https://apis.data.go.kr/1360000/LivingWthrIdxServiceV5/getUVIdxV5',
  'https://apis.data.go.kr/1360000/LivingWthrIdxServiceV4/getUVIdxV4',
];
const REGION_URL = 'https://dapi.kakao.com/v2/local/geo/coord2regioncode.json';
const KST_MS = 9 * 3600 * 1000;
const pad = n => String(n).padStart(2, '0');

// 자외선 지수 단계 (기상청)
export function uvLevel(value) {
  if (value === null) return null;
  if (value <= 2) return '낮음';
  if (value <= 5) return '보통';
  if (value <= 7) return '높음';
  if (value <= 10) return '매우높음';
  return '위험';
}

// 가장 최근 발표 'YYYYMMDDHH'와, 지금이 발표 후 몇 시간째인지
export function uvBase(now) {
  const d = new Date(now + KST_MS - 30 * 60 * 1000); // 발표 후 30분 여유
  let base = new Date(d);
  let hour = 18;
  if (d.getUTCHours() < 6) base = new Date(d.getTime() - 86400e3);
  else if (d.getUTCHours() < 18) hour = 6;
  const baseTime = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hour) - KST_MS;
  return {
    time: `${base.getUTCFullYear()}${pad(base.getUTCMonth() + 1)}${pad(base.getUTCDate())}${pad(hour)}`,
    elapsed: Math.max(0, Math.floor((now - baseTime) / 3600e3)),
  };
}

const number = value => (value === undefined || value === null || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null);

export function createUvService({fetchJson, now = () => Date.now()}) {
  const areas = new Map(); // 좌표(소수 둘째 자리) → 시군구 코드
  const cache = new Map();

  async function areaCode(kakaoKey, lat, lon) {
    const id = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    if (areas.has(id)) return areas.get(id);
    const url = new URL(REGION_URL);
    url.search = new URLSearchParams({x: String(lon), y: String(lat)});
    let data;
    try {
      data = await fetchJson(url, {Authorization: `KakaoAK ${kakaoKey}`});
    } catch (error) {
      error.step = '지역 확인(카카오)'; // 어느 단계에서 실패했는지 원인 문구에 붙습니다.
      throw error;
    }
    const region = (data.documents || []).find(d => d.region_type === 'B') || data.documents?.[0];
    if (!region?.code) throw new Error('no region');
    const code = `${String(region.code).slice(0, 5)}00000`; // 시군구 단위
    if (areas.size >= 500) areas.delete(areas.keys().next().value);
    areas.set(id, code);
    return code;
  }

  async function index(key, kakaoKey, lat, lon) {
    const area = await areaCode(kakaoKey, lat, lon);
    const {time, elapsed} = uvBase(now());
    const id = `${area}|${time}`;
    let entry = cache.get(id);
    if (!entry) {
      const request = async address => {
        const url = new URL(address);
        url.search = new URLSearchParams({serviceKey: key, pageNo: '1', numOfRows: '10', dataType: 'JSON', areaNo: area, time});
        const data = await fetchJson(url);
        const header = data?.response?.header;
        if (!header || header.resultCode !== '00') throw new Error(`생활기상지수 응답 오류 (코드 ${String(header?.resultCode ?? '').replace(/\D/g, '') || '미상'})`);
        const item = [].concat(data.response.body?.items?.item || [])[0];
        if (!item) throw new Error('no data');
        return item;
      };
      const promise = (async () => {
        let last;
        for (const address of UV_URLS) {
          try {
            return await request(address);
          } catch (error) {
            last = error;
          }
        }
        last.step = '자외선 조회';
        throw last;
      })();
      promise.catch(() => cache.delete(id));
      if (cache.size >= 300) cache.delete(cache.keys().next().value);
      entry = {promise};
      cache.set(id, entry);
    }
    const item = await entry.promise;
    // 지금에 가장 가까운 3시간 단위 값 (h0, h3, …)
    const slot = Math.floor(elapsed / 3) * 3;
    const value = number(item[`h${slot}`]) ?? number(item.h0);
    // 오늘 낮 최고값: 06시 발표의 06~18시 값 중 최대 (18시 발표 뒤에는 오늘 낮이 지나서 보여주지 않음)
    const daytime = time.endsWith('06') ? [0, 3, 6, 9].map(h => number(item[`h${h}`])).filter(v => v !== null) : [];
    const max = daytime.length ? Math.max(...daytime) : null;
    return {value, level: uvLevel(value), max, maxLevel: uvLevel(max)};
  }

  return {index};
}
