// 내가 추가한 날씨 지역 목록. 지금은 이 기기의 localStorage에 저장하고,
// 로그인이 생기면 같은 함수 모양(list/add/remove)으로 계정별 서버 저장으로 바꿉니다.
// 지역 하나: {id, name, address, lat, lon}

const KEY = 'haru-weather-places-v1';
const LIMIT = 12;
// 처음 쓰는 사람에게 보여줄 지역 하나 (지울 수 있음)
const STARTER = [{id: 'starter-seoul-jung', name: '서울 중구', address: '서울 중구', lat: 37.5636, lon: 126.9976}];

const valid = p => p
  && typeof p.id === 'string'
  && typeof p.name === 'string' && p.name.trim() && p.name.length <= 60
  && typeof p.address === 'string'
  && Number.isFinite(p.lat) && Number.isFinite(p.lon)
  && p.lat >= 32.5 && p.lat <= 39 && p.lon >= 124 && p.lon <= 132;

export function createPlaceStore(storage) {
  function read() {
    const raw = storage.getItem(KEY);
    if (raw === null) return structuredClone(STARTER);
    const items = JSON.parse(raw);
    if (!Array.isArray(items) || !items.every(valid)) throw new Error('저장한 지역 형식이 올바르지 않습니다.');
    return items;
  }
  const write = items => storage.setItem(KEY, JSON.stringify(items));

  return {
    list: async () => read(),

    async add({name, address = '', lat, lon}) {
      const items = read();
      const place = {id: crypto.randomUUID(), name: String(name).trim().slice(0, 60), address: String(address), lat: Number(lat), lon: Number(lon)};
      if (!valid(place)) throw new Error('지역 정보가 올바르지 않습니다.');
      const same = items.find(p => Math.abs(p.lat - place.lat) < 0.005 && Math.abs(p.lon - place.lon) < 0.005);
      if (same) return same; // 거의 같은 곳은 다시 추가하지 않습니다.
      if (items.length >= LIMIT) throw new Error(`지역은 ${LIMIT}곳까지 저장할 수 있어요.`);
      write([...items, place]);
      return place;
    },

    async remove(id) {
      write(read().filter(p => p.id !== id));
    },
  };
}
