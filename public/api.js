// 화면들이 같이 쓰는 하루 API 호출. 실패하면 서버가 보낸 한국어 오류 문구로 Error를 던집니다.
// 로그인이 끊긴 경우(401)에는 로그인 화면으로 보냅니다 (다른 기기에서 로그아웃했거나 관리자가 정지한 경우 등).

async function call(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    location.replace(`/login/?${new URLSearchParams({next: location.pathname + location.search})}`);
  }
  if (!response.ok) {
    const error = new Error(data.error || '요청을 처리하지 못했어요.');
    error.status = response.status;
    throw error;
  }
  return data;
}

export const getJson = path => call(path);
export const postJson = (path, body = {}) => call(path, {
  method: 'POST',
  headers: {'Content-Type': 'application/json'},
  body: JSON.stringify(body),
});
