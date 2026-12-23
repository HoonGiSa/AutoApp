import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createHunbisAutoSync} from '../core/hunbis/auto-sync.mjs';
import {toolsMark} from '../core/hunbis/mcp.mjs';
import {markedUrl} from '../scripts/hunbis-sync.mjs';

// 하루 자동 동기화: 여러 번 바뀌어도 모아서 한 번, 실행 중 또 바뀌면 끝난 뒤 한 번 더, 오픈클로가 없으면 안 함

function fakeSpawn() {
  const runs = [];
  const spawnImpl = (cmd, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    runs.push({args, env: options.env, finish(code = 0, out = '바뀐 것 없음\n하루 사용 계정 2명') { child.stdout.emit('data', out); child.emit('close', code); }});
    return child;
  };
  return {runs, spawnImpl};
}
const tick = ms => new Promise(r => setTimeout(r, ms));

test('changes are batched and a change during a run triggers one more run', async () => {
  const {runs, spawnImpl} = fakeSpawn();
  const logs = [];
  const sync = createHunbisAutoSync({env: {}, available: true, delayMs: 5, spawnImpl, log: line => logs.push(line)});
  sync.schedule(); sync.schedule(); sync.schedule();
  await tick(20);
  assert.equal(runs.length, 1, '모아서 한 번');
  assert.match(runs[0].args[0], /hunbis-sync\.mjs$/);
  sync.schedule(); // 실행 중에 또 바뀜
  runs[0].finish();
  await sync.idle();
  await tick(20);
  assert.equal(runs.length, 2, '끝난 뒤 한 번 더');
  runs[1].finish(1, 'Error: 오픈클로 오류');
  await sync.idle();
  assert.match(logs[0], /하루 자동 동기화: 바뀐 것 없음/);
  assert.match(logs[1], /실패\(1\)/);
});

test('the script is told which set of tools the server has now, so OpenClaw fetches a changed list', async () => {
  const {runs, spawnImpl} = fakeSpawn();
  let mark = '';
  const sync = createHunbisAutoSync({env: {A: '1'}, extraEnv: () => ({HARU_TOOLS_MARK: mark}), available: true, delayMs: 5, spawnImpl, log: () => {}});
  sync.schedule();
  const tool = {name: 'a', description: '하나', input: {}, run() {}};
  mark = toolsMark([{id: 'x', tools: [tool]}]); // 서버가 도구를 다 모은 뒤에 정해짐
  await tick(20);
  assert.deepEqual([runs[0].env.A, runs[0].env.HARU_TOOLS_MARK], ['1', mark]);
  assert.notEqual(toolsMark([{id: 'x', tools: [tool, {...tool, name: 'b'}]}]), mark);
  assert.notEqual(toolsMark([{id: 'x', tools: [{...tool, description: '둘'}]}]), mark);
  assert.equal(markedUrl('http://h/api/mcp', mark), `http://h/api/mcp?tools=${mark}`);
  assert.equal(markedUrl('http://h/api/mcp', '', 'http://h/api/mcp?tools=old'), 'http://h/api/mcp?tools=old', '손으로 돌리면 그대로');
});

test('does nothing without OpenClaw or when turned off', () => {
  const {runs, spawnImpl} = fakeSpawn();
  assert.equal(createHunbisAutoSync({env: {}, available: false, spawnImpl}).schedule(), false);
  assert.equal(createHunbisAutoSync({env: {HUNBIS_AUTO_SYNC: '0'}, available: true, spawnImpl}).schedule(), false);
  assert.equal(runs.length, 0);
});
