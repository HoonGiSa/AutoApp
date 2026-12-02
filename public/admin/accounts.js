// 관리자 화면의 계정 저장소.
// 지금은 로그인이 없어서 '예시 데이터'를 이 기기의 localStorage에 둡니다.
// 로그인·서버 DB가 생기면 같은 함수 모양(list/get/update)으로 /api/admin/accounts를 부르도록 바꿉니다.
// 계정 하나의 모양 (서버 DB 설계와 같게 유지):
//   {id, name, login, role: 'admin'|'member', status: 'active'|'suspended',
//    modules: ['transit', ...] (이용 가능 기능), assistant: true|false (훈비스 사용), createdAt, lastSeenAt}

const KEY = 'haru-admin-sample-v1';
export const ROLES = ['admin', 'member'];
export const STATUSES = ['active', 'suspended'];

const day = n => new Date(Date.now() - n * 86400000).toISOString();
export const SAMPLE_ACCOUNTS = [
  {id: 'u1', name: '나', login: 'owner', role: 'admin', status: 'active', modules: ['transit'], assistant: true, createdAt: day(30), lastSeenAt: day(0)},
  {id: 'u2', name: '배우자', login: 'partner', role: 'member', status: 'active', modules: ['transit'], assistant: true, createdAt: day(20), lastSeenAt: day(1)},
  {id: 'u3', name: '어머니', login: 'mom', role: 'member', status: 'active', modules: ['transit'], assistant: false, createdAt: day(10), lastSeenAt: day(4)},
  {id: 'u4', name: '테스트 계정', login: 'tester', role: 'member', status: 'suspended', modules: [], assistant: false, createdAt: day(5), lastSeenAt: day(5)},
];

function validAccount(a) {
  return a
    && typeof a.id === 'string'
    && typeof a.name === 'string' && a.name.trim() && a.name.length <= 40
    && typeof a.login === 'string'
    && ROLES.includes(a.role)
    && STATUSES.includes(a.status)
    && Array.isArray(a.modules) && a.modules.every(m => typeof m === 'string')
    && typeof a.assistant === 'boolean';
}

const activeAdmins = items => items.filter(a => a.role === 'admin' && a.status === 'active').length;

export function createAccountStore(storage, seed = SAMPLE_ACCOUNTS) {
  function read() {
    const raw = storage.getItem(KEY);
    if (raw === null) return structuredClone(seed);
    const items = JSON.parse(raw);
    if (!Array.isArray(items) || !items.every(validAccount)) throw new Error('계정 데이터 형식이 올바르지 않습니다.');
    return items;
  }

  return {
    // query: 이름·아이디 검색어, filter: 'all' | 'admin' | 'suspended'
    async list({query = '', filter = 'all'} = {}) {
      const q = query.trim().toLowerCase();
      return read().filter(a =>
        (!q || a.name.toLowerCase().includes(q) || a.login.toLowerCase().includes(q))
        && (filter === 'all' || (filter === 'admin' ? a.role === 'admin' : a.status === 'suspended')));
    },

    async get(id) {
      return read().find(a => a.id === id) || null;
    },

    async summary() {
      const items = read();
      return {
        total: items.length,
        active: items.filter(a => a.status === 'active').length,
        suspended: items.filter(a => a.status === 'suspended').length,
        admins: items.filter(a => a.role === 'admin').length,
      };
    },

    // 바꿀 수 있는 것: 역할, 상태, 이용 가능 기능, 훈비스 사용
    async update(id, changes) {
      const items = read();
      const index = items.findIndex(a => a.id === id);
      if (index < 0) throw new Error('계정을 찾을 수 없습니다.');
      const {role, status, modules, assistant} = {...items[index], ...changes};
      const next = {...items[index], role, status, modules: [...new Set(modules)], assistant};
      if (!validAccount(next)) throw new Error('계정 설정 값이 올바르지 않습니다.');
      const after = items.with(index, next);
      // 관리자가 아무도 없으면 다시 관리할 방법이 없으므로 막습니다.
      if (!activeAdmins(after)) throw new Error('사용 중인 관리자가 최소 한 명은 있어야 해요.');
      storage.setItem(KEY, JSON.stringify(after));
      return next;
    },

    async reset() {
      storage.removeItem(KEY);
    },
  };
}
