import assert from 'node:assert/strict';
import test from 'node:test';
import {createProgress, stepText} from '../core/hunbis/progress.mjs';

// 가짜 게이트웨이 WebSocket: 만든 것들을 모아 두고, 시험이 메시지를 밀어 넣음
function fakeSockets() {
  const made = [];
  class Fake {
    constructor(url) { this.url = url; this.sent = []; this.closed = false; made.push(this); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.closed = true; this.onclose?.({}); }
    push(frame) { this.onmessage?.({data: JSON.stringify(frame)}); }
  }
  return {Fake, made};
}
const toolStart = (sessionKey, name, itemId = `tool:${name}`) => ({type: 'event', event: 'agent', payload: {sessionKey, stream: 'item', data: {kind: 'tool', phase: 'start', name, itemId}}});

test('진행 표시: 보는 작업이 있을 때만 게이트웨이에 읽기 권한으로 붙고, 지켜보는 세션의 도구 시작만 알림', () => {
  const {Fake, made} = fakeSockets();
  const progress = createProgress({settings: {url: 'http://127.0.0.1:18789', token: () => 'secret-token'}, WebSocketImpl: Fake, log: {error() {}}});
  assert.equal(made.length, 0, '보는 작업이 없으면 연결하지 않음');

  const seen = [];
  const unwatch = progress.watch('agent:w1:openresponses-user:s1', name => seen.push(name));
  assert.equal(made.length, 1);
  assert.equal(made[0].url, 'ws://127.0.0.1:18789');
  made[0].push({type: 'event', event: 'connect.challenge', payload: {nonce: 'n', ts: 1}});
  const connect = made[0].sent[0];
  assert.equal(connect.method, 'connect');
  assert.deepEqual(connect.params.scopes, ['operator.read'], '읽기 권한만');
  assert.equal(connect.params.auth.token, 'secret-token');

  made[0].push(toolStart('agent:w1:openresponses-user:s1', 'browser'));
  made[0].push(toolStart('agent:w1:openresponses-user:s1', 'browser', 'exec-1')); // 같은 도구의 요약 이벤트
  made[0].push(toolStart('agent:other:openresponses-user:s9', 'read')); // 다른 계정·세션
  made[0].push({type: 'event', event: 'agent', payload: {sessionKey: 'agent:w1:openresponses-user:s1', stream: 'item', data: {kind: 'tool', phase: 'end', name: 'browser', itemId: 'tool:browser'}}});
  made[0].push({type: 'event', event: 'agent', payload: {sessionKey: 'agent:w1:openresponses-user:s1', stream: 'assistant', data: {delta: '글'}}});
  assert.deepEqual(seen, ['browser']);

  unwatch();
  assert.equal(made[0].closed, true, '보는 작업이 없어지면 닫음');
  assert.equal(progress.watching(), 0);
});

test('진행 표시: 연결이 끊기면 보는 작업이 있는 동안 다시 붙음', async () => {
  const {Fake, made} = fakeSockets();
  const progress = createProgress({settings: {url: 'http://127.0.0.1:18789', token: () => 't'}, WebSocketImpl: Fake, log: {error() {}}, retryMs: 5});
  const unwatch = progress.watch('k', () => {});
  made[0].onclose({});
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(made.length, 2);
  unwatch();
});

test('도구 이름을 작업 카드의 말로', () => {
  assert.equal(stepText('browser'), '브라우저로 보는 중');
  assert.equal(stepText('web_search'), '웹에서 찾는 중');
  assert.equal(stepText('web_fetch'), '웹 페이지 읽는 중');
  assert.equal(stepText('read'), '파일 읽는 중');
  assert.equal(stepText('write'), '파일 쓰는 중');
  assert.equal(stepText('exec'), '계산·변환하는 중');
  assert.equal(stepText('something_new'), '', '모르는 도구는 말을 바꾸지 않음');
});
