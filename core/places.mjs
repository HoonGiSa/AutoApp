import {ApiError} from './errors.mjs';
import {requireEnv} from './env.mjs';

// 카카오 로컬 검색: 여러 기능(대중교통 출발·도착지, 날씨 지역)이 같이 씁니다.
// kind: 'keyword'(장소 이름) | 'address'(주소). 결과 좌표는 x=경도, y=위도 (카카오 형식 그대로). near {x, y}: 이 근처를 먼저.
export async function searchPlaces({query, kind = 'keyword', size = 10, near = null, env = process.env, fetchJson}) {
  const text = query?.trim();
  if (!text || text.length > 150) throw new ApiError(400, '주소 또는 장소명을 150자 이내로 입력하세요.');
  const endpoint = new URL(`https://dapi.kakao.com/v2/local/search/${kind === 'address' ? 'address' : 'keyword'}.json`);
  endpoint.search = new URLSearchParams({query: text, size: String(size), ...(near && kind === 'keyword' ? {x: near.x, y: near.y} : {})}).toString();
  const data = await fetchJson(endpoint, {Authorization: `KakaoAK ${requireEnv('KAKAO_REST_API_KEY', env)}`});
  return (data.documents || []).map(d => ({
    name: d.place_name || d.road_address?.building_name || d.address_name,
    address: d.road_address_name || d.road_address?.address_name || d.address_name,
    x: d.x,
    y: d.y,
    ...(d.phone ? {phone: d.phone} : {}),
    ...(d.category_group_name ? {category: d.category_group_name} : {}),
    ...(/^https?:\/\/place\.map\.kakao\.com\//.test(d.place_url || '') ? {url: d.place_url.replace(/^http:/, 'https:')} : {}),
  }));
}

// 좌표 → 주소 (미니앱의 '지금 여기'). 없으면 null
export async function addressAt({lat, lng, env = process.env, fetchJson}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw new ApiError(400, '위치가 올바르지 않아요.');
  const endpoint = new URL('https://dapi.kakao.com/v2/local/geo/coord2address.json');
  endpoint.search = new URLSearchParams({x: String(lng), y: String(lat)}).toString();
  const [found] = (await fetchJson(endpoint, {Authorization: `KakaoAK ${requireEnv('KAKAO_REST_API_KEY', env)}`})).documents || [];
  if (!found) return null;
  return {address: found.road_address?.address_name || found.address?.address_name || '', ...(found.road_address?.building_name ? {name: found.road_address.building_name} : {})};
}

// 장소 이름이나 주소 하나를 좌표로 바꿉니다 (하루 도구용). 키워드로 먼저, 없으면 주소로 찾습니다. 못 찾으면 null.
export async function findPlace(query, {env = process.env, fetchJson} = {}) {
  if (!query) return null;
  for (const kind of ['keyword', 'address']) {
    const [first] = await searchPlaces({query, kind, size: 1, env, fetchJson}).catch(() => []);
    if (first?.x && first?.y) return first;
  }
  return null;
}
