import {newId} from '../../core/db.mjs';

// 감시 저장소: watches 표의 SQL은 여기만. 권한·규칙 검사는 watch-service.mjs가 합니다.

export function createWatchStore(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  const toWatch = row => ({
    id: row.id, userId: row.user_id, name: row.name, task: row.task, intervalMin: row.interval_min, nextAt: row.next_at, untilAt: row.until_at,
    keep: Boolean(row.keep), enabled: Boolean(row.enabled), state: row.state, conversationId: row.conversation_id || null,
    lastAt: row.last_at, lastText: row.last_text || '', alertedAt: row.alerted_at, fails: row.fails, createdAt: row.created_at,
  });

  return {
    listOf: userId => all('SELECT * FROM watches WHERE user_id = ? ORDER BY created_at', userId).map(toWatch),
    get(id, userId) {
      const row = one('SELECT * FROM watches WHERE id = ? AND user_id = ?', id, userId);
      return row ? toWatch(row) : null;
    },
    create({userId, name, task, intervalMin, nextAt, untilAt, keep, conversationId = null, now = Date.now()}) {
      const id = newId();
      run('INSERT INTO watches (id, user_id, name, task, interval_min, next_at, until_at, keep, conversation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, userId, name, task, intervalMin, nextAt, untilAt, keep ? 1 : 0, conversationId, now);
      return id;
    },
    // 고치면 다시 켜지고 실패 횟수·꺼진 까닭이 지워짐
    update(id, userId, {name, task, intervalMin, nextAt, untilAt, keep}) {
      run("UPDATE watches SET name = ?, task = ?, interval_min = ?, next_at = ?, until_at = ?, keep = ?, enabled = 1, state = '', fails = 0 WHERE id = ? AND user_id = ?",
        name, task, intervalMin, nextAt, untilAt, keep ? 1 : 0, id, userId);
    },
    // 켜져 있고 확인할 때가 된 감시 (모든 계정)
    due: now => all('SELECT * FROM watches WHERE enabled = 1 AND next_at <= ? ORDER BY next_at', now).map(toWatch),
    // 기간이 끝난 감시 (꺼진 것도)
    expired: now => all('SELECT * FROM watches WHERE until_at <= ?', now).map(toWatch),
    setNext(id, nextAt) { run('UPDATE watches SET next_at = ? WHERE id = ?', nextAt, id); },
    // 확인한 결과 적기: 확인했으면 fails 0, 못 했으면 +1
    checked(id, {at, text, ok}) {
      if (ok) run('UPDATE watches SET last_at = ?, last_text = ?, fails = 0 WHERE id = ?', at, text, id);
      else run('UPDATE watches SET fails = fails + 1 WHERE id = ?', id);
    },
    alerted(id, at) { run('UPDATE watches SET alerted_at = ? WHERE id = ?', at, id); },
    // 서버가 끔 (state: 꺼진 까닭)
    stop(id, state) { run('UPDATE watches SET enabled = 0, state = ? WHERE id = ?', state, id); },
    setEnabled(id, userId, enabled, nextAt) {
      run("UPDATE watches SET enabled = ?, next_at = ?, state = '', fails = 0 WHERE id = ? AND user_id = ?", enabled ? 1 : 0, nextAt, id, userId);
    },
    setConversation(id, conversationId) { run('UPDATE watches SET conversation_id = ? WHERE id = ?', conversationId, id); },
    remove: id => run('DELETE FROM watches WHERE id = ?', id).changes > 0,
    // 계정 완전 삭제 (이미 트랜잭션 안에서 불림)
    removeUser(userId) { run('DELETE FROM watches WHERE user_id = ?', userId); },
  };
}
