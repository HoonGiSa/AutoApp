import {ApiError} from './errors.mjs';

// 필수 환경변수를 읽습니다. 값이 없으면 어떤 설정이 필요한지 알려주는 503 오류를 냅니다.
export function requireEnv(name, env = process.env) {
  const value = env[name]?.trim();
  if (!value) {
    throw new ApiError(503, `${name} 설정이 필요합니다. 서버 환경변수를 확인하고 다시 실행 또는 배포하세요.`);
  }
  return value;
}
