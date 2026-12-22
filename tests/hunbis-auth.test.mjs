import test from 'node:test';
import assert from 'node:assert/strict';
import {hunbisAgents, maskEmail, openaiProfile} from '../scripts/hunbis-auth.mjs';

// 하루 로그인 복구 도구가 읽는 오픈클로 출력 해석

test('finds the OpenAI login, only Haru-made Hunbis agents, and hides emails', () => {
  assert.equal(openaiProfile('Auth profiles (main):\n- openai:default (oauth, someone@example.com)\n- anthropic:x\n'), 'openai:default');
  assert.equal(openaiProfile('Auth profiles (main):\n(none)\n'), null);
  assert.deepEqual(hunbisAgents(['main', 'hunbis', 'hunbis-c5f9ffc115', 'hunbis-dee3642028', 'haru-bg-dee3642028', 'hunbis-XYZ']), ['hunbis-c5f9ffc115', 'hunbis-dee3642028', 'haru-bg-dee3642028']);
  assert.equal(maskEmail('activated for someone.name@gmail.com'), 'activated for <이메일>');
});
