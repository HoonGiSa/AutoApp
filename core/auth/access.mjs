import {ApiError} from '../errors.mjs';

// 권한 검사를 한곳에 모읍니다. 누가 무엇을 할 수 있는지는 이 파일만 보면 됩니다.
// 요청마다 경로에 붙은 access 값으로 검사합니다:
//   'public'           누구나 (상태 확인, 로그인 시작·콜백)
//   'user'             로그인한 사람
//   'admin'            관리자
//   'feature:<id>'     그 기능을 쓸 수 있는 사람 (기능 모듈 API의 기본값, 관리자는 모든 기능)
// 나중에 훈비스·기기 토큰도 같은 검사를 거칩니다 ('hunbis' 기능 권한).

export const HUNBIS = 'hunbis';

export function canUse(account, feature) {
  if (!account || account.status !== 'active') return false;
  return account.role === 'admin' || account.features.includes(feature);
}

export function check(access, account) {
  if (access === 'public') return;
  if (!account) throw new ApiError(401, '로그인이 필요해요.');
  if (access === 'user') return;
  if (access === 'admin') {
    if (account.role !== 'admin') throw new ApiError(403, '관리자만 쓸 수 있어요.');
    return;
  }
  if (access.startsWith('feature:')) {
    if (!canUse(account, access.slice('feature:'.length))) throw new ApiError(403, '이 기능을 쓸 권한이 없어요. 관리자에게 문의하세요.');
    return;
  }
  throw new ApiError(403, '허용되지 않은 요청이에요.');
}

// 새 계정이 처음 받는 기능: 지금 있는 모든 기능 모듈 (훈비스는 관리자가 따로 켬)
export const defaultFeatures = moduleIds => [...moduleIds];
