// 하루 비서·일꾼의 모델 설정 (scripts/hunbis-sync.mjs): GPT가 막히면 Claude Code 로그인으로 클로드가 대신 답함 (2026-12-17)
import assert from 'node:assert/strict';
import test from 'node:test';
import {FALLBACK, FALLBACK_RUNTIME, HOST_TOOLS, NODE_TOOLS, modelSetting, workerTools} from '../scripts/hunbis-sync.mjs';

test('연결된 기기의 파일·명령 도구는 하루 비서와 일꾼 모두 이름으로 막음', () => {
  for (const name of ['dir_list', 'file_fetch', 'file_write', 'node_exec']) assert.ok(NODE_TOOLS.includes(name), name);
  for (const name of NODE_TOOLS) {
    assert.ok(HOST_TOOLS.includes(name), `하루 비서 ${name}`);
    for (const sandbox of [false, true]) assert.ok(workerTools(['haru-a'], {sandbox}).deny.includes(name), `일꾼 ${name}`);
  }
});

test('대체 모델은 클로드이고 API 열쇠가 아니라 Claude Code 로그인으로만 돎', () => {
  assert.match(FALLBACK, /^anthropic\//);
  assert.deepEqual(FALLBACK_RUNTIME, {agentRuntime: {id: 'claude-cli'}});
});

test('비서 모델 설정: primary는 지금 값 그대로, 대체 모델만 붙임', () => {
  const fallback = 'anthropic/claude-sonnet-5-5';
  // 문자열(대체 모델을 안 받는 형태) → 객체로, 로그인 고정 꼬리도 그대로
  assert.deepEqual(modelSetting('openai/gpt-6-astra@openai:profile', {fallback}), {primary: 'openai/gpt-6-astra@openai:profile', fallbacks: [fallback]});
  assert.deepEqual(modelSetting({primary: 'openai/gpt-6-astra', fallbacks: ['x/y']}, {fallback}), {primary: 'openai/gpt-6-astra', fallbacks: [fallback]});
  // 새 비서는 기본 모델
  assert.deepEqual(modelSetting(undefined, {model: 'openai/m', fallback}), {primary: 'openai/m', fallbacks: [fallback]});
  // 대체 모델을 끄면 빈 목록 (엄격하게 primary만)
  assert.deepEqual(modelSetting('openai/m', {fallback: ''}), {primary: 'openai/m', fallbacks: []});
});
