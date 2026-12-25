import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createTraceWipe, findCodex, ONE_OFF} from '../core/hunbis/wipe-traces.mjs';

// 한 번 쓰고 버리는 비서의 남은 기록(사진까지) 지우기

const ASK = 'haru-ask-0123456789';
const id = n => `01a2aba3-bb4c-79e2-8ae8-72d29101840${n}`;

test('records left behind by one-off agents are erased; the ones in use wait for next time', async t => {
  const home = mkdtempSync(join(tmpdir(), 'haru-wipe-'));
  t.after(() => rmSync(home, {recursive: true, force: true}));
  const place = join(home, '.openclaw', 'agents', ASK, 'agent', 'codex-home');
  const day = join(place, 'sessions', '2026', '12', '25');
  mkdirSync(day, {recursive: true});
  const file = n => join(day, `rollout-2026-12-25T14-19-24-${id(n)}.jsonl`);
  for (const n of [1, 2]) writeFileSync(file(n), 'PHOTO');
  writeFileSync(join(day, 'other.txt'), 'x');
  // 지운 줄의 흔적이 파일에 남아 있는 DB
  const db = new DatabaseSync(join(place, 'thread_history_1.sqlite'));
  db.exec("CREATE TABLE a (b TEXT)");
  db.prepare('INSERT INTO a VALUES (?)').run('SECRETPHOTO'.repeat(2000));
  db.exec('DELETE FROM a');
  db.close();
  assert.ok(readFileSync(join(place, 'thread_history_1.sqlite')).includes('SECRETPHOTO'));
  // 클로드가 대신 답한 기록은 그 비서의 것만
  const claude = name => join(home, '.claude', 'projects', `C--Users-x--openclaw-workspace-${name}`);
  for (const name of [ASK, 'hunbis-0123456789']) { mkdirSync(claude(name), {recursive: true}); writeFileSync(join(claude(name), 'a.jsonl'), 'x'); }
  const calls = [];
  const execImpl = (program, args, {env}, done) => {
    calls.push([program, ...args, env.CODEX_HOME]);
    if (args[2] === id(2)) return done(new Error('쓰는 중'));
    rmSync(file(1));
    return done(null);
  };
  const logs = [];
  const {wipe} = createTraceWipe({home, codex: () => 'codex', execImpl, log: line => logs.push(line)});
  assert.deepEqual(await wipe(ASK), {gone: 1, left: 1});
  assert.deepEqual(calls[0], ['codex', 'delete', '--force', id(1), place]);
  assert.ok(!readFileSync(join(place, 'thread_history_1.sqlite')).includes('SECRETPHOTO'));
  assert.deepEqual([existsSync(file(2)), existsSync(claude(ASK)), existsSync(claude('hunbis-0123456789'))], [true, false, true]);
  assert.ok(logs.every(line => !line.includes(id(2))));
});

test('agents with a running conversation are never touched', async () => {
  const {wipe} = createTraceWipe({home: 'Z:/없음', codex: () => { throw new Error('부르면 안 됨'); }});
  for (const agent of ['hunbis-0123456789', 'haru-bg-0123456789', 'haru-work-0123456789', 'haru-ask-../../x', 'main']) await assert.rejects(wipe(agent), /한 번 쓰고/);
  assert.ok(ONE_OFF.test('haru-mini-0123456789'));
  assert.deepEqual(await wipe(ASK), {gone: 0, left: 0}, '기록이 없으면 아무 일도 없음');
  assert.equal(findCodex('Z:/없음'), null);
});
