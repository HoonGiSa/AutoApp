import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {createRecall, FOUND_MAX} from '../core/hunbis/recall.mjs';
import {createMessengerStore} from '../core/messenger-store.mjs';

// 지난 대화 찾아보기: 그 계정의 모든 대화에서 글을 찾고, 찾은 글의 앞뒤를 읽음

const at = text => Date.parse(`${text}+09:00`);

function setup() {
  const db = openDb(':memory:');
  const accounts = createAccountStore(db);
  const make = (email, subject) => accounts.createAccount({email, name: email[0], role: 'admin', features: [], provider: 'google', subject});
  const me = make('me@example.com', 'g0');
  const other = make('other@example.com', 'g1');
  const store = createMessengerStore(db);
  const talk = (user, title) => store.createConversation({userId: user.id, title, now: at('2026-11-01T09:00')});
  const say = (user, conversation, role, text, when, status = 'done') => store.addMessage({userId: user.id, conversationId: conversation.id, role, text, status, now: at(when)});
  return {me, other, store, talk, say, recall: createRecall({db})};
}

test('Haru finds old words across all of this account\'s conversations, newest first, never another account\'s', () => {
  const t = setup();
  const food = t.talk(t.me, '맛집');
  const room = t.talk(t.me, '하루 비서');
  t.say(t.me, food, 'user', '성수동 파스타 식당 어디였지', '2026-11-20T12:00');
  t.say(t.me, food, 'assistant', '성수동의 파스타 식당은 오월이에요.', '2026-11-20T12:01');
  t.say(t.me, room, 'user', '식당 예약해 줘', '2026-12-01T10:00');
  t.say(t.other, t.talk(t.other, '남의 대화'), 'user', '성수동 파스타 비밀', '2026-12-02T10:00');
  const found = t.recall.search(t.me.id, {words: '파스타 식당'});
  assert.equal(found.total, 2);
  assert.deepEqual(found.found.map(f => [f.who, f.talk, f.at]), [['하루', '맛집', '2026-11-20 12:01'], ['사용자', '맛집', '2026-11-20 12:00']]);
  // 모두 든 글이 없으면 하나라도 든 글
  const loose = t.recall.search(t.me.id, {words: '예약 오월'});
  assert.equal(loose.total, 2);
  assert.ok(loose.note);
  assert.equal(t.recall.search(t.me.id, {words: '비밀'}).total, 0);
  assert.equal(t.recall.search(t.me.id, {words: '%'}).total, 0, '%는 글자 그대로');
});

test('dates are Korean days, and the question just asked is not its own answer', () => {
  const t = setup();
  const room = t.talk(t.me, '하루 비서');
  t.say(t.me, room, 'user', '우산 샀어', '2026-12-01T00:00');
  t.say(t.me, room, 'user', '우산 잃어버렸어', '2026-12-01T23:59');
  t.say(t.me, room, 'user', '우산 또 샀어', '2026-12-02T00:00');
  assert.equal(t.recall.search(t.me.id, {from: '2026-12-01', to: '2026-12-01'}).total, 2);
  const asked = t.say(t.me, room, 'user', '우산 언제 샀지?', '2026-12-05T10:00');
  t.say(t.me, room, 'assistant', '우산 찾는 중', '2026-12-05T10:00', 'pending');
  assert.equal(t.recall.search(t.me.id, {words: '우산'}, {conversationId: room.id, askedAt: asked.createdAt}).total, 3);
  assert.throws(() => t.recall.search(t.me.id, {}), /찾을 말이나 날짜/);
  assert.throws(() => t.recall.search(t.me.id, {from: '2026-02-30'}), /날짜로/);
});

test('reading a found message brings its neighbours in order; long results stay inside the tool limit', () => {
  const t = setup();
  const room = t.talk(t.me, '하루 비서');
  const said = Array.from({length: 12}, (_, i) => t.say(t.me, room, i % 2 ? 'assistant' : 'user', `글 ${i}`, '2026-12-01T10:00')); // 같은 시각이어도 순서대로
  assert.deepEqual(t.recall.read(t.me.id, {message: said[5].id, around: 2}).messages.map(m => m.text), ['글 3', '글 4', '글 5', '글 6', '글 7']);
  assert.deepEqual(t.recall.read(t.me.id, {message: said[0].id, around: 1}).messages.map(m => m.text), ['글 0', '글 1']);
  assert.throws(() => t.recall.read(t.other.id, {message: said[5].id}), /찾지 못했어요/);
  const long = Array.from({length: 15}, (_, i) => t.say(t.me, room, 'assistant', `긴글${i} ${'가'.repeat(5000)} 끝말`, `2026-12-02T10:${10 + i}`));
  const read = t.recall.read(t.me.id, {message: long[7].id, around: 10});
  assert.ok(read.messages.some(m => m.message === long[7].id) && JSON.stringify(read).length < 12000);
  const found = t.recall.search(t.me.id, {words: '끝말'});
  assert.equal(found.found.length, FOUND_MAX);
  assert.equal(found.total, 15);
  assert.ok(found.found[0].text.includes('끝말') && JSON.stringify(found).length < 12000);
});
