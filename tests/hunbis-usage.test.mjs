import test from 'node:test';
import assert from 'node:assert/strict';
import {claudeUsage, createUsage, gatewayCall, gptUsage, resetTime, runClaudeUsage} from '../core/hunbis/usage.mjs';
import {levelOf, resetText} from '../public/hunbis/usage.js';

// 나의 하루: 연결된 AI의 사용량 한도 (GPT는 오픈클로, 클로드는 Claude Code /usage)

const NOW = Date.parse('2026-12-22T10:00:00+09:00');
const GPT = {providers: [{provider: 'openai', plan: 'plus', accountEmail: 'secret@example.com', billing: [{amount: 3}], windows: [{label: '5h', usedPercent: 19.4, resetAt: 111}, {label: 'Week', usedPercent: 5, resetAt: 222}]}]};
const CLAUDE = `You are currently using your subscription

Current session: 8% used · 4h 21m of 5h · resets Dec 22, 2:20pm (Asia/Seoul)
Current week (all models): 12% used · day 5 of 7 · resets Dec 24, 11pm (Asia/Seoul)
Current week (Fable): 23% used · resets Dec 24, 11pm (Asia/Seoul)

Last 24h · 99 requests
  100%  Check which models`;

test('limits are read from both answers, and nothing personal is passed on', async () => {
  const usage = createUsage({settings: {}, now: () => NOW, askGateway: async () => GPT, askClaude: async () => ({num_turns: 0, result: CLAUDE}), hasClaude: () => true});
  const {updatedAt, ais} = await usage.read();
  assert.equal(updatedAt, NOW);
  assert.deepEqual(ais.map(ai => [ai.id, ai.plan, ai.windows]), [
    ['gpt', 'Plus', [{label: '5시간 한도', used: 19, resetAt: 111}, {label: '주간 한도', used: 5, resetAt: 222}]],
    ['claude', '', [{label: '5시간 한도', used: 8, resetAt: Date.parse('2026-12-22T14:20:00+09:00')}, {label: '주간 한도', used: 12, resetAt: Date.parse('2026-12-24T23:00:00+09:00')}]],
  ]);
  assert.ok(!JSON.stringify(ais).includes('secret@') && !JSON.stringify(ais).includes('billing'));
});

test('reset times: midnight and noon, the turn of the year, other time zones', () => {
  assert.equal(resetTime('resets Dec 23, 12am (Asia/Seoul)', NOW), Date.parse('2026-12-23T00:00:00+09:00'));
  assert.equal(resetTime('resets Dec 23, 12:30pm (Asia/Seoul)', NOW), Date.parse('2026-12-23T12:30:00+09:00'));
  assert.equal(resetTime('resets Jan 2, 9am (Asia/Seoul)', NOW), Date.parse('2027-01-02T09:00:00+09:00'));
  assert.equal(resetTime('resets Dec 23, 9am (UTC)', NOW), null);
  assert.throws(() => claudeUsage('로그인이 필요해요'));
  assert.throws(() => gptUsage({providers: []}));
});

test('one AI failing leaves the other; answers are kept for a minute; a question that reached the model stops further asking', async () => {
  let at = NOW;
  let asked = 0;
  const usage = createUsage({settings: {}, now: () => at, log: () => {}, askGateway: async () => GPT, askClaude: async () => { asked += 1; return {num_turns: 1, result: '무슨 뜻이죠?'}; }, hasClaude: () => true});
  const [gpt, claude] = (await usage.read()).ais;
  assert.equal(gpt.windows.length, 2);
  assert.deepEqual([claude.windows, Boolean(claude.error)], [[], true]);
  at += 30 * 1000;
  await Promise.all([usage.read(), usage.read()]);
  at += 60 * 1000;
  await usage.read();
  assert.equal(asked, 1, '모델에게 간 뒤로는 다시 부르지 않음');
  const none = createUsage({settings: {}, askGateway: async () => GPT, hasClaude: () => false});
  assert.deepEqual((await none.read()).ais.map(ai => ai.id), ['gpt'], 'Claude Code가 없는 컴퓨터');
});

test('Claude Code runs without the server\'s secrets', async () => {
  let options;
  await runClaudeUsage({bin: 'claude', env: {PATH: '/bin', GOOGLE_CLIENT_SECRET: 's', ANTHROPIC_API_KEY: 'k', KMA_API_KEY: 'm'}, run: (_bin, args, opts, done) => { options = opts; assert.deepEqual(args.slice(0, 2), ['-p', '/usage']); done(null, '{"num_turns":0}'); }});
  assert.deepEqual(options.env, {PATH: '/bin'});
});

test('the gateway is asked once, read-only, and the connection is closed', async () => {
  const sent = [];
  let closed = 0;
  class Fake {
    constructor(url) { assert.equal(url, 'ws://gw'); setImmediate(() => this.say({type: 'event', event: 'connect.challenge'})); }
    say(frame) { this.onmessage({data: JSON.stringify(frame)}); }
    send(text) { const frame = JSON.parse(text); sent.push(frame); setImmediate(() => this.say({type: 'res', id: frame.id, ok: true, payload: frame.method === 'connect' ? {} : GPT})); }
    close() { closed += 1; }
  }
  assert.deepEqual(await gatewayCall({settings: {url: 'http://gw', token: () => 't'}, method: 'usage.status', WebSocketImpl: Fake}), GPT);
  assert.deepEqual(sent.map(f => f.method), ['connect', 'usage.status']);
  assert.deepEqual(sent[0].params.scopes, ['operator.read']);
  assert.ok(closed >= 1);
});

test('the screen says when the limit fills up again in plain words', () => {
  assert.equal(resetText(Date.parse('2026-12-22T14:20:00+09:00'), NOW), '오늘 오후 2:20에 다시 채워져요');
  assert.equal(resetText(Date.parse('2026-12-23T00:05:00+09:00'), NOW), '내일 오전 12:05에 다시 채워져요');
  assert.match(resetText(Date.parse('2026-12-27T23:00:00+09:00'), NOW), /^12월 27일 \(일\) 오후 11:00에/);
  assert.deepEqual([resetText(null, NOW), resetText(NOW - 1, NOW)], ['', '곧 다시 채워져요']);
  assert.deepEqual([0, 69, 70, 90].map(levelOf), ['low', 'low', 'mid', 'high']);
});
