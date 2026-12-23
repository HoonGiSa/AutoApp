import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

// 하루 자동 동기화: 관리자가 계정의 권한·역할·상태를 바꾸면 scripts/hunbis-sync.mjs를 뒤에서 실행해
// 그 계정의 오픈클로 비서·하루 도구 연결을 만들거나 끊습니다 (예전엔 미니서버에서 npm run hunbis:sync를 직접 실행해야 했음).
// - 여러 번 바꿔도 잠깐(2초) 모아서 한 번만, 실행 중에 또 바뀌면 끝난 뒤 한 번 더.
// - 오픈클로가 없는 컴퓨터(노트북 개발 등)나 HUNBIS_AUTO_SYNC=0이면 아무것도 하지 않습니다.
// - 동기화 스크립트는 토큰을 출력하지 않습니다. 결과 줄만 서버 로그에 남깁니다.

const SCRIPT = fileURLToPath(new URL('../../scripts/hunbis-sync.mjs', import.meta.url));
const openclawEntry = env => env.OPENCLAW_ENTRY || join(env.APPDATA || '', 'npm', 'node_modules', 'openclaw', 'openclaw.mjs');

// extraEnv(): 실행할 때 스크립트에 더 넘길 값 (도구 목록 표시 HARU_TOOLS_MARK — 서버가 도구를 다 모은 뒤에 알 수 있어 함수로)
export function createHunbisAutoSync({env = process.env, extraEnv = () => ({}), delayMs = 2000, spawnImpl = spawn, log = console.log, available} = {}) {
  const enabled = env.HUNBIS_AUTO_SYNC !== '0' && (available ?? existsSync(openclawEntry(env)));
  let timer = null;
  let running = null;
  let again = false;

  function run() {
    timer = null;
    running = new Promise(resolve => {
      const child = spawnImpl(process.execPath, [SCRIPT], {env: {...env, ...extraEnv()}, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
      let out = '';
      child.stdout?.on('data', chunk => { out += chunk; });
      child.stderr?.on('data', chunk => { out += chunk; });
      child.on('error', error => { log(`하루 자동 동기화 실패: ${error.message}`); resolve(false); });
      child.on('close', code => {
        const lines = out.split('\n').map(l => l.trim()).filter(Boolean).slice(-6).join(' / ');
        log(code === 0 ? `하루 자동 동기화: ${lines}` : `하루 자동 동기화 실패(${code}): ${lines.slice(0, 300)}`);
        resolve(code === 0);
      });
    }).finally(() => {
      running = null;
      if (again) { again = false; schedule(); }
    });
    return running;
  }

  function schedule() {
    if (!enabled) return false;
    if (running) { again = true; return true; }
    clearTimeout(timer);
    timer = setTimeout(run, delayMs);
    timer.unref?.();
    return true;
  }

  return {enabled, schedule, idle: () => running || Promise.resolve()};
}
