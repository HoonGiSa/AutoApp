import {newId} from '../../core/db.mjs';

// 모니터링 저장소: watches 표의 SQL은 여기만. 권한·규칙 검사는 watch-service.mjs가 합니다.

export function createWatchStore(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  const toWatch = row => ({
    id: row.id, userId: row.user_id, name: row.name, task: row.task, look: row.look, intervalMin: row.interval_min, nextAt: row.next_at, soon: Boolean(row.soon), untilAt: row.until_at,
    keep: Boolean(row.keep), enabled: Boolean(row.enabled), state: row.state, conversationId: row.conversation_id || null,
    lastAt: row.last_at, lastText: row.last_text || '', alertedAt: row.alerted_at, fails: row.fails, createdAt: row.created_at,
  });

  return {
    listOf: userId => all('SELECT * FROM watches WHERE user_id = ? ORDER BY created_at', userId).map(toWatch),
    get(id, userId) {
      const row = one('SELECT * FROM watches WHERE id = ? AND user_id = ?', id, userId);
      return row ? toWatch(row) : null;
    },
    create({userId, name, task, look = 'web', intervalMin, nextAt, untilAt, keep, conversationId = null, now = Date.now()}) {
      const id = newId();
      run('INSERT INTO watches (id, user_id, name, task, look, interval_min, next_at, until_at, keep, conversation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, userId, name, task, look, intervalMin, nextAt, untilAt, keep ? 1 : 0, conversationId, now);
      return id;
    },
    // 고치기: 켜짐·꺼진 까닭은 부르는 쪽이 정함(보통 다시 켜고 까닭을 지움, 목표를 이뤄 꺼진 것은 꺼진 채로), 실패 횟수는 지움. soon: 곧 한 번 확인
    update(id, userId, {name, task, look, intervalMin, nextAt, soon, untilAt, keep, enabled = true, state = ''}) {
      run('UPDATE watches SET name = ?, task = ?, look = ?, interval_min = ?, next_at = ?, soon = ?, until_at = ?, keep = ?, enabled = ?, state = ?, fails = 0 WHERE id = ? AND user_id = ?',
        name, task, look, intervalMin, nextAt, soon ? 1 : 0, untilAt, keep ? 1 : 0, enabled ? 1 : 0, state, id, userId);
    },
    // 켜져 있고 확인할 때가 된(또는 곧 확인하기로 한) 모니터링 (모든 계정)
    due: now => all('SELECT * FROM watches WHERE enabled = 1 AND (next_at <= ? OR soon = 1) ORDER BY next_at', now).map(toWatch),
    // 기간이 끝난 모니터링 (꺼진 것도). until_at 0은 끝나는 날 없음
    expired: now => all('SELECT * FROM watches WHERE until_at > 0 AND until_at <= ?', now).map(toWatch),
    setNext(id, nextAt) { run('UPDATE watches SET next_at = ?, soon = 0 WHERE id = ?', nextAt, id); },
    // 확인한 결과 적기: 확인했으면 fails 0, 못 했으면 +1
    checked(id, {at, text, ok}) {
      if (ok) run('UPDATE watches SET last_at = ?, last_text = ?, fails = 0 WHERE id = ?', at, text, id);
      else run('UPDATE watches SET fails = fails + 1 WHERE id = ?', id);
    },
    alerted(id, at) { run('UPDATE watches SET alerted_at = ? WHERE id = ?', at, id); },
    // 서버가 끔 (state: 꺼진 까닭)
    stop(id, state) { run('UPDATE watches SET enabled = 0, state = ? WHERE id = ?', state, id); },
    setEnabled(id, userId, enabled, nextAt, soon = false) {
      run("UPDATE watches SET enabled = ?, next_at = ?, soon = ?, state = '', fails = 0 WHERE id = ? AND user_id = ?", enabled ? 1 : 0, nextAt, soon ? 1 : 0, id, userId);
    },
    setConversation(id, conversationId) { run('UPDATE watches SET conversation_id = ? WHERE id = ?', conversationId, id); },
    remove: id => run('DELETE FROM watches WHERE id = ?', id).changes > 0,
    // 계정 완전 삭제 (이미 트랜잭션 안에서 불림)
    removeUser(userId) { run('DELETE FROM watches WHERE user_id = ?', userId); },
  };
}
