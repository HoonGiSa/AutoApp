// ODsay 경로 저장: ODsay 서버 키는 하루 30회뿐이라(2026-12-08 확인) 같은 구간의 경로는 오래 다시 씁니다.
// - ODsay 길찾기에는 출발 시각이 없어 같은 출발·도착이면 언제 찾아도 거의 같은 경로 → TTL_MS(12시간) 동안 저장.
//   계속 바뀌는 '몇 분 뒤 도착'은 실시간 도착정보가 매번 새로 가져오므로 저장과 상관없음.
// - 서버를 다시 켜도(반영할 때마다) 남도록 파일(data/route-cache.json)에도 둡니다. 파일을 못 읽거나 못 쓰면 메모리로만.
// - 화면의 새로고침(↻)은 fresh로 저장을 건너뛰고 새로 받습니다(index.mjs).
// - 실패 결과는 저장하지 않습니다. 받는 중인 요청(promise)은 메모리에만 두어 동시에 온 같은 검색이 이어받습니다.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';

export const TTL_MS = 12 * 3600 * 1000;
export const LIMIT = 60; // 구간 수 (구간마다 경로 20개 남짓, 파일이 수 MB를 넘지 않게)
const WRITE_DELAY_MS = 2000;

export function createPathCache({file = null, now = () => Date.now(), log = console} = {}) {
  const saved = new Map(); // key → {time, paths}
  const pending = new Map(); // key → promise (받는 중)
  let writeTimer = null;

  if (file) {
    try {
      for (const [key, entry] of Object.entries(JSON.parse(readFileSync(file, 'utf8')))) {
        if (Array.isArray(entry?.paths) && now() - entry.time < TTL_MS) saved.set(key, entry);
      }
    } catch {} // 처음이거나 깨진 파일: 비어 있는 채로 시작
  }

  function save() {
    if (!file) return;
    clearTimeout(writeTimer);
    writeTimer = setTimeout(() => {
      try {
        mkdirSync(dirname(file), {recursive: true});
        writeFileSync(file, JSON.stringify(Object.fromEntries(saved)));
      } catch (error) {
        log.warn?.('경로 저장 파일을 쓰지 못함', error.code || '');
      }
    }, WRITE_DELAY_MS);
    writeTimer.unref?.();
  }

  // fetch(): 실제로 받아 오는 함수. fresh면 저장을 건너뜀(받는 중인 같은 요청은 이어받음).
  function get(key, fetch, {fresh = false} = {}) {
    if (pending.has(key)) return pending.get(key);
    const entry = saved.get(key);
    if (!fresh && entry && now() - entry.time < TTL_MS) return Promise.resolve(entry.paths);
    const promise = Promise.resolve().then(fetch).then(paths => {
      saved.delete(key); // 순서를 맨 뒤로 (오래된 것부터 지움)
      saved.set(key, {time: now(), paths});
      while (saved.size > LIMIT) saved.delete(saved.keys().next().value);
      save();
      return paths;
    }).finally(() => pending.delete(key));
    pending.set(key, promise);
    return promise;
  }

  return {get, size: () => saved.size};
}
