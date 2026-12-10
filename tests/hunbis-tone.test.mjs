// 하루 말투: 글·음성 모두 존댓말 (사용자 요청 2026-12-10 — 반말로 답하는 일이 있었음)
import test from 'node:test';
import assert from 'node:assert/strict';
import {agentInstructions} from '../scripts/hunbis-sync.mjs';
import {VOICE_HINT} from '../public/hunbis/voice-rules.js';

test('하루 비서 지침과 음성 안내에 존댓말 규칙이 있음', () => {
  const text = agentInstructions({name: '홍길동'});
  assert.match(text, /언제나 존댓말/);
  assert.match(text, /사용자가 반말로 말하거나[^\n]*존댓말을 유지/);
  assert.match(VOICE_HINT, /반드시 존댓말/);
});
