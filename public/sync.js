// 계정별 서버 저장(동기화): 설정·홈 위젯 배치·저장한 길·날씨 지역을 로그인한 계정의 서버(core/user-data.mjs)에도 저장합니다.
// - 화면은 지금처럼 이 기기의 localStorage에서 바로 읽어 빠르게 그립니다 (theme.js도 그대로 읽음).
// - 바꿀 때는 syncedStorage로 쓰면 기기에 저장하고, 곧이어 서버에도 보냅니다 (실패하면 다음에 다시 보냄).
// - 화면을 열 때·앱으로 돌아올 때 서버 값을 받아, 다른 기기에서 바뀐 값이 있으면 기기에 넣고 화면을 한 번 새로 엽니다.
// - 이 기기에 다른 계정의 값이 남아 있으면 지우고 내 값을 받습니다. 로그인 전에 쓰던 값은 처음 로그인한 계정으로 옮깁니다.
// 로그인이 꺼져 있으면 아무것도 하지 않습니다 (지금처럼 기기에만 저장).
// 화면(DOM) 없이 불러올 수 있게, 불러오는 순간에는 localStorage를 건드리지 않습니다 (테스트가 Node에서 불러옴).

export const SYNCED_KEYS = ['haru-settings-v1', 'haru-home-widgets-v1', 'commute-pilot-trips-v2', 'haru-weather-places-v1', 'haru-apps-order-v1', 'haru-hunbis-prefs-v1', 'haru-location-v1', 'haru-mini-order-v1'];
// 이 기기에만 두지만 계정이 바뀌거나 로그아웃하면 지워야 하는 값 (날씨 화면이 빨리 뜨도록 받아 둔 날씨·마지막 위치, public/weather/weather-data.js)
export const DEVICE_KEYS = ['haru-weather-cache-v1', 'haru-weather-position-v1', 'haru-mini-seen-v1'];
const OWNER_KEY = 'haru-sync-owner'; // 이 기기의 저장 값이 어느 계정 것인지
const DIRTY_KEY = 'haru-sync-dirty'; // 아직 서버에 못 보낸 이름들
const RELOAD_KEY = 'haru-sync-reloaded-at';
const API = '/api/account/data';
const FLUSH_DELAY_MS = 300;

const local = () => globalThis.localStorage;
const synced = key => SYNCED_KEYS.includes(key);

function readDirty() {
  try { return new Set(JSON.parse(local().getItem(DIRTY_KEY) || '[]').filter(synced)); } catch { return new Set(); }
}
function writeDirty(set) {
  if (set.size) local().setItem(DIRTY_KEY, JSON.stringify([...set]));
  else local().removeItem(DIRTY_KEY);
}

let flushTimer = null;
let flushing = null;
let activeAccount = null; // 지금 로그인한 계정 (startSync가 정함)
// 이 기기의 값이 지금 계정 것으로 확인된 뒤에만 서버로 보냅니다 (다른 계정 값을 내 계정에 올리지 않게).
const canSend = () => Boolean(activeAccount) && local().getItem(OWNER_KEY) === activeAccount;

function markDirty(key) {
  const dirty = readDirty();
  dirty.add(key);
  writeDirty(dirty);
  if (!canSend()) return;
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => flushSync(), FLUSH_DELAY_MS);
}

// 저장 코드(settings.js, home/layout.js, transit/storage.js, weather/my-places.js)에 localStorage 대신 넘기는 저장소
export const syncedStorage = {
  getItem: key => local().getItem(key),
  setItem(key, value) {
    local().setItem(key, value);
    if (synced(key)) markDirty(key);
  },
  removeItem(key) {
    local().removeItem(key);
    if (synced(key)) markDirty(key);
  },
};

// 못 보낸 값을 서버로 보냅니다. keepalive라서 저장 직후 화면을 옮겨도 끝까지 보냅니다.
export function flushSync() {
  clearTimeout(flushTimer);
  if (!canSend()) return Promise.resolve();
  if (flushing) return flushing.then(() => (readDirty().size ? flushSync() : undefined));
  flushing = (async () => {
    for (const key of readDirty()) {
      const value = local().getItem(key);
      const response = await fetch(API, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({key, value}),
        keepalive: true,
      }).catch(() => null);
      if (!response?.ok) return; // 로그인 끊김·서버 꺼짐 등: 남겨 두고 다음에 다시
      // 보내는 사이에 또 바뀌었으면 남겨 둡니다.
      if (local().getItem(key) === value) {
        const dirty = readDirty();
        dirty.delete(key);
        writeDirty(dirty);
      }
    }
  })().finally(() => { flushing = null; });
  return flushing;
}

// 서버 값과 이 기기 값을 맞춥니다. 바뀐 값이 있으면 true.
//   서버에 있고 이 기기에서 아직 안 보낸 변경이 없으면 → 서버 값으로
//   서버에 없고 이 기기에 있으면 → 서버로 보냄 (로그인 전에 쓰던 값 옮기기 포함)
export function mergeServerValues({storage, accountId, values}) {
  const owner = storage.getItem(OWNER_KEY);
  if (owner && owner !== accountId) {
    // 다른 계정이 쓰던 기기: 그 사람 값은 지우고 내 값만 받습니다.
    for (const key of [...SYNCED_KEYS, ...DEVICE_KEYS]) storage.removeItem(key);
    storage.removeItem(DIRTY_KEY);
  }
  let dirty;
  try { dirty = new Set(JSON.parse(storage.getItem(DIRTY_KEY) || '[]')); } catch { dirty = new Set(); }
  let changed = false;
  for (const key of SYNCED_KEYS) {
    if (dirty.has(key)) continue;
    const server = typeof values?.[key] === 'string' ? values[key] : null;
    const mine = storage.getItem(key);
    if (server === null) {
      if (mine !== null) dirty.add(key);
    } else if (server !== mine) {
      storage.setItem(key, server);
      changed = true;
    }
  }
  storage.setItem(OWNER_KEY, accountId);
  if (dirty.size) storage.setItem(DIRTY_KEY, JSON.stringify([...dirty]));
  else storage.removeItem(DIRTY_KEY);
  return changed;
}

async function pull(accountId) {
  await flushSync(); // 먼저 이 기기에서 바꾼 것을 보내야 서버 값으로 덮지 않습니다 (내 계정 값일 때만 보냄)
  const response = await fetch(API).catch(() => null);
  if (!response?.ok) return;
  const {values} = await response.json();
  const changed = mergeServerValues({storage: local(), accountId, values});
  await flushSync();
  if (!changed) return;
  // 다른 기기에서 바뀐 값을 화면에 보이도록 한 번 새로 엽니다 (잇달아 새로 열리지 않게 10초에 한 번만).
  const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
  if (Date.now() - last < 10000) return;
  sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  location.reload();
}

// shell.js가 로그인 정보(/api/auth/me)를 받은 뒤 부릅니다.
export function startSync(me) {
  const accountId = me?.enabled && me.account?.id;
  if (!accountId) return;
  activeAccount = accountId;
  pull(accountId);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pull(accountId);
  });
}

// 로그아웃할 때: 못 보낸 값을 보내고, 이 기기에 남은 계정 값을 지웁니다 (가족이 같은 기기를 쓸 수 있으니).
export async function clearSyncedData() {
  await flushSync().catch(() => {});
  for (const key of [...SYNCED_KEYS, ...DEVICE_KEYS, OWNER_KEY, DIRTY_KEY]) local().removeItem(key);
}
