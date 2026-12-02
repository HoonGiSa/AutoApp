import {ApiError} from './errors.mjs';

// 외부 API를 JSON으로 호출합니다.
// 요청 주소에는 인증키가 들어갈 수 있으므로 오류 메시지에 주소나 원본 응답을 담지 않습니다.
export async function fetchJson(url, headers = {}) {
  let response;
  try {
    response = await fetch(url, {headers, signal: AbortSignal.timeout(15000)});
  } catch {
    throw new ApiError(502, '외부 서비스에 연결하지 못했습니다. 잠시 후 다시 시도하세요.');
  }
  if (!response.ok) {
    throw new ApiError(502, `외부 API 요청이 거절되었습니다 (${response.status}). 키·권한·허용 IP·호출 한도를 확인하세요.`);
  }
  return response.json();
}
