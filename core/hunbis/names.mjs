import {createHash} from 'node:crypto';

// 하루 계정 ↔ 오픈클로 이름. 계정 ID(대소문자 섞인 무작위 문자열)를 오픈클로 이름에 쓸 수 있는 짧은 표시로 바꿉니다.
// scripts/hunbis-sync.mjs(비서 만들기)와 하루 메신저(그 비서에게 말 걸기)가 같이 씁니다.
export const slugFor = userId => createHash('sha256').update(userId).digest('hex').slice(0, 10);
export const agentIdFor = userId => `hunbis-${slugFor(userId)}`;
export const serverFor = userId => `haru-${slugFor(userId)}`;
// 뒤 작업을 하는 일꾼 비서 (core/hunbis/work.mjs, 사용자에게는 보이지 않음)
export const workerIdFor = userId => `haru-work-${slugFor(userId)}`;
// 뒤 실행 전용 비서와 그 하루 도구 연결 (브리핑·모니터링을 사용자와의 대화와 동시에 돌리는 곳, messenger.report의 apart. 사용자에게는 보이지 않음)
export const backIdFor = userId => `haru-bg-${slugFor(userId)}`;
export const backServerFor = backIdFor;
// 미니앱을 만드는 비서 (core/hunbis/mini.mjs, 도구가 하나도 없음 — 글로 코드만 씀. 사용자에게는 보이지 않음)
export const miniIdFor = userId => `haru-mini-${slugFor(userId)}`;
// 미니앱 안에서 사용자가 누른 부탁에 답하는 비서 (core/hunbis/mini-ai.mjs, 도구가 하나도 없음)
export const askIdFor = userId => `haru-ask-${slugFor(userId)}`;
// 그 연결의 토큰 권한: 평소 하루 토큰(scopes 'hunbis')과 달라서, 도구 호출이 뒤 실행에서 온 것인지 하루 서버가 알 수 있음
export const BACK_SCOPE = 'hunbis-back';
