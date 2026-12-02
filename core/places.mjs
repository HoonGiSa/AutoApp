import {ApiError} from './errors.mjs';
import {requireEnv} from './env.mjs';

// 카카오 로컬 검색: 여러 기능(대중교통 출발·도착지, 날씨 지역)이 같이 씁니다.
// kind: 'keyword'(장소 이름) | 'address'(주소). 결과 좌표는 x=경도, y=위도 (카카오 형식 그대로).
export async function searchPlaces({query, kind = 'keyword', size = 10, env = process.env, fetchJson}) {
  const text = query?.trim();
  if (!text || text.length > 150) throw new ApiError(400, '주소 또는 장소명을 150자 이내로 입력하세요.');
  const endpoint = new URL(`https://dapi.kakao.com/v2/local/search/${kind === 'address' ? 'address' : 'keyword'}.json`);
  endpoint.search = new URLSearchParams({query: text, size: String(size)}).toString();
  const data = await fetchJson(endpoint, {Authorization: `KakaoAK ${requireEnv('KAKAO_REST_API_KEY', env)}`});
  return (data.documents || []).map(d => ({
    name: d.place_name || d.road_address?.building_name || d.address_name,
    address: d.road_address_name || d.road_address?.address_name || d.address_name,
    x: d.x,
    y: d.y,
  }));
}
