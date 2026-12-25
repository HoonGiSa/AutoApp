import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {sessionKeyFor} from './gateway.mjs';
import {createTraceWipe, ONE_OFF} from './wipe-traces.mjs';

// 하루에서 대화를 지우면 오픈클로 쪽 그 대화(세션)도 지웁니다 (미니서버에서만, 뒤에서 하나씩).
//   openclaw sessions delete <키> --agent <비서> --yes --json
// - 오픈클로는 지운 대화 기록을 '.jsonl.deleted.<시각>' 보관본으로 남깁니다(하루가 대화로는 다시 못 씀).
//   보관본 기억 조각을 지우는 'openclaw memory forget'은 게이트웨이를 멈춰야만 돌아서 여기선 하지 않습니다.
// - 오픈클로가 없는 컴퓨터(노트북 개발 등)에서는 아무것도 하지 않습니다. 실패해도 하루 쪽 삭제는 그대로이고 로그만 남깁니다.

const openclawEntry = env => env.OPENCLAW_ENTRY || join(env.APPDATA || '', 'npm', 'node_modules', 'openclaw', 'openclaw.mjs');

export function createSessionForget({env = process.env, spawnImpl = spawn, log = console.log, available, wiper = createTraceWipe({log})} = {}) {
  const entry = openclawEntry(env);
  const enabled = available ?? existsSync(entry);
  let queue = Promise.resolve();

  const runCli = args => new Promise(resolve => {
    const child = spawnImpl(process.execPath, [entry, ...args], {env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    let out = '';
    child.stdout?.on('data', chunk => { out += chunk; });
    child.stderr?.on('data', chunk => { out += chunk; });
    child.on('error', error => resolve({ok: false, out: error.message}));
    child.on('close', code => resolve({ok: code === 0, out}));
  });

  // 아직 쓰는 중이라 남은 것이 있으면 30초·5분 뒤에 다시 (다음에 쓸 때까지 사진이 남아 있지 않게)
  async function wipe(agentId, again = [30_000, 300_000]) {
    const {left} = await wiper.wipe(agentId).catch(error => { log(`남은 기록 지우기 실패: ${error.message}`); return {left: 1}; });
    if (left && again.length) setTimeout(() => { queue = queue.then(() => wipe(agentId, again.slice(1))); }, again[0]).unref();
  }

  function forget(agentId, session) {
    if (!enabled) return Promise.resolve(false);
    const key = sessionKeyFor(agentId, session);
    queue = queue.then(async () => {
      const thread = wiper.threadOf(agentId, key); // 세션을 지우면 연결도 없어지므로 먼저 읽음
      const {ok, out} = await runCli(['sessions', 'delete', key, '--agent', agentId, '--yes', '--json']);
      log(ok
        ? `하루 대화 삭제: ${agentId} ${session}`
        : `하루 대화 삭제 실패(답을 받기 전에 지운 대화면 정상): ${agentId} ${session}: ${out.replace(/\s+/g, ' ').trim().slice(0, 200)}`);
      // 오픈클로 밖(코덱스·클로드)에 남은 기록(사진까지)도 지움: 이 세션의 것, 한 번 쓰고 버리는 비서면 남은 것 모두
      if (ok && thread) await wiper.remove(agentId, thread).then(gone => { if (!gone) log(`남은 기록 지우기 실패: ${agentId}`); }, error => log(`남은 기록 지우기 실패: ${error.message}`));
      if (ONE_OFF.test(agentId)) await wipe(agentId);
      return ok;
    });
    return queue;
  }

  return {enabled, forget, idle: () => queue};
}
