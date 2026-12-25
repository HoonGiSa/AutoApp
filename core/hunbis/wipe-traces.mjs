import {execFile} from 'node:child_process';
import {existsSync, readdirSync, rmSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

// 오픈클로 세션을 지워도 남는 기록 지우기 (2026-12-25 확인): 오픈클로가 GPT를 부를 때 쓰는 코덱스가 비서마다 agent/codex-home 에
// 대화 전체(사진까지)를 따로 남기고, GPT가 막혀 클로드가 대신 답하면 Claude Code도 ~/.claude/projects 에 남김.
// 한 번 쓰고 버리는 비서(미니앱 안의 부탁에 답하는 haru-ask, 앱을 만드는 haru-mini)만 — 여기 남은 기록은 모두 필요 없는 것. 이어지는 대화가 있는 비서에는 쓰지 말 것.
//   ① codex delete <기록 id> (정식 명령. 아직 쓰는 중인 기록은 코덱스가 거절하므로 안전, 다음에 지워짐)
//   ② thread_history_*.sqlite 정리(VACUUM): 지운 자리에 남은 흔적까지
export const ONE_OFF = /^haru-(?:ask|mini)-[0-9a-f]{10}$/;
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

export function createTraceWipe({home = homedir(), state = join(home, '.openclaw'), codex = () => findCodex(state), execImpl = execFile, log = console.log} = {}) {
  const run = (file, args, env) => new Promise(resolve => { execImpl(file, args, {env: {...process.env, ...env}, windowsHide: true, timeout: 30_000}, error => resolve(!error)); });

  // → {gone, left}: 지운 기록 수와 아직 쓰는 중이라 남은 수
  async function wipe(agentId) {
    if (!ONE_OFF.test(agentId)) throw new Error('한 번 쓰고 버리는 비서만 지울 수 있어요.');
    const place = join(state, 'agents', agentId, 'agent', 'codex-home');
    const kept = filesUnder(join(place, 'sessions')).concat(filesUnder(join(place, 'archived_sessions'))).filter(path => ID.test(path));
    let gone = 0;
    if (kept.length) {
      const program = codex();
      if (!program) { log('미니앱 AI 기록 지우기 실패: 코덱스를 찾지 못함'); return {gone, left: kept.length}; }
      for (const path of kept) if (await run(program, ['delete', '--force', ID.exec(path)[1]], {CODEX_HOME: place})) gone += 1;
      for (const item of ls(place).filter(one => /^thread_history_\d+\.sqlite$/.test(one.name))) {
        try {
          const db = new DatabaseSync(join(place, item.name), {timeout: 3000});
          try { db.exec('VACUUM'); db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get(); } finally { db.close(); }
        } catch (error) { log(`미니앱 AI 기록 정리 실패(다음에 다시): ${error.message}`); }
      }
    }
    // 클로드가 대신 답한 기록: 그 비서의 작업 폴더 이름으로 된 곳만
    for (const item of ls(join(home, '.claude', 'projects')).filter(one => one.isDirectory() && one.name.endsWith(`-openclaw-workspace-${agentId}`))) rmSync(join(home, '.claude', 'projects', item.name), {recursive: true, force: true});
    if (gone < kept.length) log(`미니앱 AI 기록: ${gone}개 지움, ${kept.length - gone}개는 아직 쓰는 중이라 다음에`);
    return {gone, left: kept.length - gone};
  }
  return {wipe};
}
