// 저장한 이동(출발지·도착지)을 보관합니다. 기기에 두고, 로그인했으면 계정별 서버에도 저장합니다 (화면이 /sync.js의 syncedStorage를 넘김).
// 경유지(via)는 선택: 있으면 그곳을 거치는 경로만 찾습니다 (서버 modules/transit/via.mjs).
// 경로나 도착정보 결과는 금방 낡으므로 저장하지 않습니다. 즐겨찾기한 경로는 알아보는 열쇠(route-pins.js)만 pinnedRoutes에 둡니다.
import {MAX_PINS, pinsOf, validPinKey} from './route-pins.js';

// 기존 사용자의 저장 목록을 잃지 않도록 키 이름은 바꾸지 않습니다.
const KEY = 'commute-pilot-trips-v2';
const LEGACY = 'commute-pilot-v1';

function validPlace(p) {
  return p
    && typeof p.name === 'string'
    && typeof p.address === 'string'
    && p.x !== '' && p.y !== '' && p.x != null && p.y != null
    && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))
    && Math.abs(Number(p.x)) <= 180 && Math.abs(Number(p.y)) <= 90;
}

function validTrip(t) {
  return t
    && typeof t.name === 'string'
    && t.name.trim().length > 0
    && t.name.length <= 40
    && validPlace(t.origin)
    && validPlace(t.destination)
    && (t.via == null || validPlace(t.via));
}

// 'A → 경유지 → B' (목록·위젯에 보이는 길 설명)
export const tripPath = trip => [trip.origin, trip.via, trip.destination].filter(Boolean).map(p => p.name).join(' → ');

export function createTripRepository(storage) {
  function read() {
    const raw = storage.getItem(KEY);
    if (raw !== null) {
      const items = JSON.parse(raw);
      const valid = Array.isArray(items)
        && items.every(t => validTrip(t) && typeof t.id === 'string')
        && new Set(items.map(t => t.id)).size === items.length;
      // 형식이 깨진 데이터는 덮어쓰지 않고 그대로 둡니다.
      if (!valid) throw new Error('저장 정보 형식을 확인할 수 없습니다. 기존 정보는 변경하지 않았습니다.');
      return items;
    }

    // 예전 버전(이동 1개만 저장)의 데이터를 한 번만 옮깁니다.
    const legacyRaw = storage.getItem(LEGACY);
    if (!legacyRaw) return [];
    const legacy = JSON.parse(legacyRaw);
    if (!validTrip(legacy)) throw new Error('이전 저장 정보를 읽을 수 없습니다. 기존 정보는 보존했습니다.');
    const items = [{
      id: crypto.randomUUID(),
      name: legacy.name.trim(),
      origin: legacy.origin,
      destination: legacy.destination,
      updatedAt: new Date().toISOString(),
    }];
    storage.setItem(KEY, JSON.stringify(items));
    // 새 기록을 안전하게 쓴 다음에만 지웁니다. 그래야 삭제한 항목이 되살아나지 않습니다.
    storage.removeItem(LEGACY);
    return items;
  }

  return {
    async list() {
      return read();
    },

    async get(id) {
      return read().find(t => t.id === id) || null;
    },

    async save(input) {
      if (!validTrip(input)) throw new Error('이름과 선택한 출발지·경유지·도착지를 확인하세요.');
      const items = read();
      const index = items.findIndex(t => t.id === input.id);
      if (input.id && index < 0) throw new Error('이동 정보가 다른 창에서 삭제되었습니다. 새 이동으로 저장하세요.');
      const name = input.name.trim();
      if (items.some(t => t.name === name && t.id !== input.id)) {
        throw new Error('같은 이름이 있습니다. 다른 이름을 입력하거나 기존 이동을 불러와 수정하세요.');
      }
      const item = {
        id: input.id || crypto.randomUUID(),
        name,
        origin: input.origin,
        destination: input.destination,
        ...(input.via ? {via: input.via} : {}),
        updatedAt: new Date().toISOString(),
      };
      // 이름만 바꿀 때 즐겨찾기한 경로를 잃지 않습니다.
      const pins = index >= 0 ? pinsOf(items[index]) : [];
      if (pins.length) item.pinnedRoutes = pins;
      if (index >= 0) items[index] = item;
      else items.push(item);
      storage.setItem(KEY, JSON.stringify(items));
      return item;
    },

    // 경로 즐겨찾기 켜기·끄기. 바뀐 즐겨찾기 목록을 돌려줍니다.
    async setPinned(id, key, pinned) {
      if (!validPinKey(key)) throw new Error('즐겨찾기할 경로를 알아보지 못했어요.');
      const items = read();
      const trip = items.find(t => t.id === id);
      if (!trip) throw new Error('저장한 길이 다른 창에서 삭제되었습니다.');
      let pins = pinsOf(trip).filter(k => k !== key);
      if (pinned) {
        if (pins.length >= MAX_PINS) throw new Error(`경로 즐겨찾기는 길 하나에 ${MAX_PINS}개까지예요.`);
        pins = [...pins, key];
      }
      if (pins.length) trip.pinnedRoutes = pins;
      else delete trip.pinnedRoutes;
      storage.setItem(KEY, JSON.stringify(items));
      return pins;
    },

    async remove(id) {
      storage.setItem(KEY, JSON.stringify(read().filter(t => t.id !== id)));
    },
  };
}
