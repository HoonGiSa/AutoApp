import {createHash} from 'node:crypto';

// 하루 계정 ↔ 오픈클로 이름. 계정 ID(대소문자 섞인 무작위 문자열)를 오픈클로 이름에 쓸 수 있는 짧은 표시로 바꿉니다.
// scripts/hunbis-sync.mjs(비서 만들기)와 하루 메신저(그 비서에게 말 걸기)가 같이 씁니다.
export const slugFor = userId => createHash('sha256').update(userId).digest('hex').slice(0, 10);
export const agentIdFor = userId => `hunbis-${slugFor(userId)}`;
export const serverFor = userId => `haru-${slugFor(userId)}`;
// 뒤 작업을 하는 일꾼 비서 (core/hunbis/work.mjs, 사용자에게는 보이지 않음)
export const workerIdFor = userId => `haru-work-${slugFor(userId)}`;
