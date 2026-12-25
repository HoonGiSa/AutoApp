import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, readdirSync, rmSync, statSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

// 오픈클로 세션을 지워도 남는 기록 지우기 (2026-12-25 확인): 오픈클로가 GPT를 부를 때 쓰는 코덱스가 비서마다 agent/codex-home 에
// 대화 전체(사진까지)를 따로 남기고, GPT가 막혀 클로드가 대신 답하면 Claude Code도 ~/.claude/projects 에 남김.
// 두 가지로 지움 (사용자 결정 2026-12-25):
//   remove: 지우는 세션이 쓰던 바로 그 기록 하나 — 모든 비서. 어느 기록인지는 세션을 지우기 전에 오픈클로의 연결표에서 읽음(threadOf)
//   wipe: 한 번 쓰고 버리는 비서(앱 안에서 답하는 haru-ask, 앱을 만드는 haru-mini, 뒤 작업 haru-work, 뒤 실행 haru-bg)에 남은 것 모두. 이어지는 대화가 있는 하루 비서에는 쓰지 말 것.
// 방법: ① codex delete <기록 id> (정식 명령. 아직 쓰는 중인 기록은 코덱스가 거절하므로 안전) ② thread_history_*.sqlite 정리(VACUUM): 지운 자리에 남은 흔적까지
export const ONE_OFF = /^haru-(?:ask|mini|work|bg)-[0-9a-f]{10}$/;
const AGENT = /^(?:hunbis|haru-(?:ask|mini|work|bg))-[0-9a-f]{10}$/;
const THREAD = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const YOUNG_MS = 30 * 60 * 1000; // 오래 걸리는 작업이 쓰는 중일 수 있는 새 기록은 한꺼번에 지울 때 건너뜀 (앱 안에서 답하는 비서는 바로 — 사진이 남지 않게)
const ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/;
const ls = dir => { try { return readdirSync(dir, {withFileTypes: true}); } catch { return []; } };
const filesUnder = dir => ls(dir).flatMap(item => (item.isDirectory() ? filesUnder(join(dir, item.name)) : [join(dir, item.name)]));

// 오픈클로가 받아 둔 코덱스 프로그램 (판이 바뀌면 폴더 이름도 바뀌어 매번 찾음)
export function findCodex(state) {
  for (const project of ls(join(state, 'npm', 'projects')).filter(item => item.isDirectory() && item.name.startsWith('openclaw-codex'))) {
    const base = join(state, 'npm', 'projects', project.name, 'node_modules', '@openai');
    for (const pack of ls(base)) for (const target of ls(join(base, pack.name, 'vendor'))) {
      for (const name of ['codex.exe', 'codex']) { const path = join(base, pack.name, 'vendor', target.name, 'bin', name); if (existsSync(path)) return path; }
    }
  }
  return null;
}

export function createTraceWipe({home = homedir(), state = join(home, '.openclaw'), codex = () => findCodex(state), execImpl = execFile, now = Date.now, log = console.log} = {}) {
  const run = (file, args, env) => new Promise(resolve => { execImpl(file, args, {env: {...process.env, ...env}, windowsHide: true, timeout: 30_000}, error => resolve(!error)); });

  const homeOf = agentId => join(state, 'agents', agentId, 'agent', 'codex-home');
  const recordsOf = agentId => filesUnder(join(homeOf(agentId), 'sessions')).concat(filesUnder(join(homeOf(agentId), 'archived_sessions'))).filter(path => ID.test(path));

  // 그 세션이 쓰던 코덱스 기록 id (오픈클로 연결표를 읽기만 함. 없거나 모양이 바뀌었으면 null)
  function threadOf(agentId, sessionKey) {
    const file = join(state, 'state', 'openclaw.sqlite');
    if (!existsSync(file)) return null;
    try {
      const db = new DatabaseSync(file, {readOnly: true, timeout: 3000});
      try {
        const row = db.prepare("SELECT value_json FROM plugin_state_entries WHERE plugin_id = 'codex' AND namespace = 'app-server-thread-bindings' AND entry_key = ?").get(`session-key:${agentId}:${createHash('sha256').update(sessionKey).digest('base64url')}`);
        const id = row ? JSON.parse(row.value_json).binding?.threadId : null;
        return THREAD.test(id || '') ? id : null;
      } finally { db.close(); }
    } catch (error) { log(`코덱스 기록 찾기 실패: ${error.message}`); return null; }
  }

  // 기록들을 지우고 DB의 빈자리까지 정리 → 지운 수
  async function erase(agentId, ids) {
    const place = homeOf(agentId);
    let gone = 0;
    if (ids.length) {
      const program = codex();
      if (!program) { log('남은 기록 지우기 실패: 코덱스를 찾지 못함'); return 0; }
      for (const id of ids) if (await run(program, ['delete', '--force', id], {CODEX_HOME: place})) gone += 1;
      if (gone) for (const item of ls(place).filter(one => /^thread_history_\d+\.sqlite$/.test(one.name))) {
        try {
          const db = new DatabaseSync(join(place, item.name), {timeout: 3000});
          try { db.exec('VACUUM'); db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get(); } finally { db.close(); }
        } catch (error) { log(`남은 기록 정리 실패(다음에 다시): ${error.message}`); }
      }
    }
    return gone;
  }

  // 세션 하나가 쓰던 기록만 → 지웠는지 (기록 파일이 없으면 지울 것이 없으니 true)
  async function remove(agentId, id) {
    if (!AGENT.test(agentId) || !THREAD.test(id || '')) throw new Error('지울 기록이 올바르지 않아요.');
    if (!recordsOf(agentId).some(path => ID.exec(path)[1] === id)) return true;
    return await erase(agentId, [id]) === 1;
  }

  // 한 번 쓰고 버리는 비서에 남은 것 모두 → {gone, left}: 지운 수와 아직 쓰는 중이라 남은 수
  async function wipe(agentId) {
    if (!ONE_OFF.test(agentId)) throw new Error('한 번 쓰고 버리는 비서만 지울 수 있어요.');
    const age = agentId.startsWith('haru-ask-') ? 0 : YOUNG_MS;
    const kept = recordsOf(agentId).filter(path => { try { return now() - statSync(path).mtimeMs >= age; } catch { return false; } });
    const gone = await erase(agentId, kept.map(path => ID.exec(path)[1]));
    // 클로드가 대신 답한 기록: 그 비서의 작업 폴더 이름으로 된 곳만
    for (const item of ls(join(home, '.claude', 'projects')).filter(one => one.isDirectory() && one.name.endsWith(`-openclaw-workspace-${agentId}`))) rmSync(join(home, '.claude', 'projects', item.name), {recursive: true, force: true});
    if (gone < kept.length) log(`남은 기록: ${gone}개 지움, ${kept.length - gone}개는 아직 쓰는 중이라 다음에`);
    return {gone, left: kept.length - gone};
  }
  return {threadOf, remove, wipe};
}
