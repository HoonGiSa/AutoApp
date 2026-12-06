// 관리자 화면이 부르는 서버 API (/api/admin/..., 서버가 관리자인지 검사합니다).
// 계정 하나의 모양: {id, name, email, role: 'admin'|'member', status: 'active'|'disabled',
//   features: ['transit', 'weather', 'hunbis', ...], createdAt, lastLoginAt, welcomed}  (시간은 UTC 밀리초)
import {getJson, postJson} from '/api.js';

// query: 이름·이메일 검색어, filter: 'all' | 'admin' | 'disabled' → {accounts, summary, features}
export const listAccounts = ({query = '', filter = 'all'} = {}) =>
  getJson(`/api/admin/accounts?${new URLSearchParams({q: query, filter})}`);

// → {account, loginMethods: [{id, providerName, label, createdAt, lastUsedAt}], sessions: 로그인된 기기 수}
export const getAccount = id => getJson(`/api/admin/account?${new URLSearchParams({id})}`);

// 바꿀 수 있는 것: role, status, features (사용 중인 관리자가 한 명은 남아야 함, 정지하면 모든 기기 로그아웃)
export const updateAccount = (id, changes) => postJson('/api/admin/account', {id, ...changes});

// 계정 완전히 지우기 (정지된 다른 사람 계정만, 대화·첨부·저장 값·하루 비서 에이전트까지)
export const deleteAccount = id => postJson('/api/admin/account/delete', {id});

// 그 계정의 로그인 방법 연결 끊기 (마지막 하나를 끊으면 그 계정은 로그인할 수 없음)
export const unlinkLoginMethod = (userId, id) => postJson('/api/admin/login-methods/delete', {userId, id});

// 가입 허용 목록: [{email, role, createdAt, acceptedAt, acceptedName}]
export const listInvites = () => getJson('/api/admin/invites').then(data => data.invites);
export const addInvite = (email, role) => postJson('/api/admin/invites', {email, role}).then(data => data.invites);
export const removeInvite = email => postJson('/api/admin/invites/delete', {email}).then(data => data.invites);
