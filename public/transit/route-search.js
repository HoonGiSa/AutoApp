// 경로 검색: 서버가 ODsay를 호출해 경로를 정렬하고 실시간 도착정보용 토큰을 붙여 돌려줍니다.

const API = '/api/transit';

export async function searchRoutes(coords, fetcher = fetch) {
  const response = await fetcher(`${API}/routes?` + new URLSearchParams(coords));
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('경로 응답을 읽지 못했습니다. 잠시 후 다시 시도하세요.');
  }
  if (!response.ok) throw new Error(data.error || '경로 조회에 실패했습니다.');
  return data;
}
