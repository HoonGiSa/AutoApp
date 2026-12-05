import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {sessionKeyFor} from './gateway.mjs';

// 하루에서 대화를 지우면 오픈클로 쪽 그 대화(세션)도 지웁니다 (미니서버에서만, 뒤에서 하나씩).
//   openclaw sessions delete <키> --agent <비서> --yes --json
// - 오픈클로는 지운 대화 기록을 '.jsonl.deleted.<시각>' 보관본으로 남깁니다(훈비스가 대화로는 다시 못 씀).
//   보관본 기억 조각을 지우는 'openclaw memory forget'은 게이트웨이를 멈춰야만 돌아서 여기선 하지 않습니다.
// - 오픈클로가 없는 컴퓨터(노트북 개발 등)에서는 아무것도 하지 않습니다. 실패해도 하루 쪽 삭제는 그대로이고 로그만 남깁니다.

const openclawEntry = env => env.OPENCLAW_ENTRY || join(env.APPDATA || '', 'npm', 'node_modules', 'openclaw', 'openclaw.mjs');

export function createSessionForget({env = process.env, spawnImpl = spawn, log = console.log, available} = {}) {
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

  function forget(agentId, session) {
    if (!enabled) return Promise.resolve(false);
    const key = sessionKeyFor(agentId, session);
    queue = queue.then(async () => {
      const {ok, out} = await runCli(['sessions', 'delete', key, '--agent', agentId, '--yes', '--json']);
      log(ok
        ? `훈비스 대화 삭제: ${agentId} ${session}`
        : `훈비스 대화 삭제 실패(답을 받기 전에 지운 대화면 정상): ${agentId} ${session}: ${out.replace(/\s+/g, ' ').trim().slice(0, 200)}`);
      return ok;
    });
    return queue;
  }

  return {enabled, forget, idle: () => queue};
}
