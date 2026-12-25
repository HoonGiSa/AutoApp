import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createSessionForget} from '../core/hunbis/forget-session.mjs';

// 하루에서 대화를 지우면 오픈클로에서도 그 대화(세션)를 하나씩 차례로 지웁니다.

function fakeSpawn(codes) {
  const calls = [];
  const spawnImpl = (_node, args) => {
    calls.push(args.slice(1));
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    const code = codes.shift() ?? 0;
    setImmediate(() => { child.stdout.emit('data', '{"ok":true}'); child.emit('close', code); });
    return child;
  };
  return {calls, spawnImpl};
}

test('deletes the OpenClaw session of a deleted conversation, one at a time', async () => {
  const {calls, spawnImpl} = fakeSpawn([0, 1]);
  const logs = [];
  const forget = createSessionForget({env: {OPENCLAW_ENTRY: 'openclaw.mjs'}, spawnImpl, log: line => logs.push(line), available: true, wiper: {threadOf: () => null}});
  forget.forget('hunbis-aaaaaaaaaa', 'haru-c-0123456789abcdef');
  const second = forget.forget('hunbis-aaaaaaaaaa', 'haru-messenger');
  assert.equal(await second, false, '두 번째는 실패');
  assert.deepEqual(calls, [
    ['sessions', 'delete', 'agent:hunbis-aaaaaaaaaa:openresponses-user:haru-c-0123456789abcdef', '--agent', 'hunbis-aaaaaaaaaa', '--yes', '--json'],
    ['sessions', 'delete', 'agent:hunbis-aaaaaaaaaa:openresponses-user:haru-messenger', '--agent', 'hunbis-aaaaaaaaaa', '--yes', '--json'],
  ]);
  assert.match(logs[0], /^하루 대화 삭제: /);
  assert.match(logs[1], /실패/);
});

test('one-off agents also lose the records kept outside OpenClaw; the conversation agent loses only the deleted one', async () => {
  const {spawnImpl} = fakeSpawn([0, 0]);
  const wiped = [];
  const forget = createSessionForget({env: {}, spawnImpl, log: () => {}, available: true, wiper: {threadOf: (agent, key) => (key.endsWith('haru-c-1') ? 'T1' : null), remove: async (agent, id) => { wiped.push(`${agent} ${id}`); return true; }, wipe: async agent => { wiped.push(agent); return {left: 0}; }}});
  await forget.forget('hunbis-aaaaaaaaaa', 'haru-c-1');
  await forget.forget('haru-ask-aaaaaaaaaa', 'haru-ask-1');
  assert.deepEqual(wiped, ['hunbis-aaaaaaaaaa T1', 'haru-ask-aaaaaaaaaa'], '하루 비서는 지우는 대화의 기록 하나만');
});

test('does nothing where OpenClaw is not installed', async () => {
  const {calls, spawnImpl} = fakeSpawn([]);
  const forget = createSessionForget({env: {}, spawnImpl, available: false});
  assert.equal(await forget.forget('hunbis-aaaaaaaaaa', 'haru-c-1'), false);
  assert.equal(calls.length, 0);
});
