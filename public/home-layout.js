// 홈 화면에 올린 위젯 목록(순서·설정)을 보관합니다.
// 지금은 이 기기의 localStorage에 저장합니다. 로그인과 서버 DB가 생기면
// 같은 함수 모양(list/add/update/remove/move)으로 사용자별 서버 저장으로 바꿉니다.

const KEY = 'haru-home-widgets-v1';
const ID_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
const LIMIT = 30;

function validWidget(w) {
  return w
    && typeof w.id === 'string'
    && ID_PATTERN.test(w.module)
    && ID_PATTERN.test(w.type)
    && w.settings !== null
    && typeof w.settings === 'object'
    && !Array.isArray(w.settings);
}

export function createLayoutRepository(storage) {
  function read() {
    const raw = storage.getItem(KEY);
    if (raw === null) return [];
    const items = JSON.parse(raw);
    if (!Array.isArray(items) || !items.every(validWidget)) {
      throw new Error('홈 화면 설정 형식을 확인할 수 없습니다. 기존 설정은 변경하지 않았습니다.');
    }
    return items;
  }

  function write(items) {
    storage.setItem(KEY, JSON.stringify(items));
    return items;
  }

  return {
    async list() {
      return read();
    },

    async add({module, type, settings = {}}) {
      const item = {id: crypto.randomUUID(), module, type, settings};
      if (!validWidget(item)) throw new Error('위젯 정보가 올바르지 않습니다.');
      const items = read();
      if (items.length >= LIMIT) throw new Error(`위젯은 ${LIMIT}개까지 올릴 수 있어요.`);
      write([...items, item]);
      return item;
    },

    async update(id, settings) {
      const items = read();
      const item = items.find(w => w.id === id);
      if (!item) throw new Error('위젯이 다른 창에서 삭제되었습니다.');
      item.settings = settings;
      if (!validWidget(item)) throw new Error('위젯 설정이 올바르지 않습니다.');
      write(items);
      return item;
    },

    async remove(id) {
      write(read().filter(w => w.id !== id));
    },

    // 끌어서 바꾼 순서를 통째로 저장합니다. 위젯 목록이 그사이 바뀌었으면 거절합니다.
    async reorder(ids) {
      const items = read();
      const byId = new Map(items.map(w => [w.id, w]));
      if (ids.length !== items.length || new Set(ids).size !== ids.length || !ids.every(id => byId.has(id))) {
        throw new Error('위젯 목록이 다른 창에서 바뀌었어요. 다시 시도해 주세요.');
      }
      return write(ids.map(id => byId.get(id)));
    },

    // offset: -1이면 위로, 1이면 아래로 한 칸 옮깁니다.
    async move(id, offset) {
      const items = read();
      const from = items.findIndex(w => w.id === id);
      const to = from + offset;
      if (from < 0 || to < 0 || to >= items.length) return items;
      const [item] = items.splice(from, 1);
      items.splice(to, 0, item);
      return write(items);
    },
  };
}
