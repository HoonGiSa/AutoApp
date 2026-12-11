import {newId} from '../../core/db.mjs';

// 브리핑 저장소: briefings·briefing_items 표의 SQL은 여기만. 권한·규칙 검사는 briefing-service.mjs가 합니다.

const parse = text => {
  try { return text ? JSON.parse(text) : null; } catch { return null; }
};

export function createBriefingStore(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const transaction = work => {
    db.exec('BEGIN');
    try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  };

  const itemsOf = id => all('SELECT text FROM briefing_items WHERE briefing_id = ? ORDER BY position', id).map(row => row.text);
  const toBriefing = row => ({
    id: row.id, userId: row.user_id, name: row.name, nextAt: row.next_at, repeat: parse(row.repeat), enabled: Boolean(row.enabled),
    conversationId: row.conversation_id || null, lastSentAt: row.last_sent_at, createdAt: row.created_at, items: itemsOf(row.id),
  });
  function putItems(id, items) {
    run('DELETE FROM briefing_items WHERE briefing_id = ?', id);
    const insert = db.prepare('INSERT INTO briefing_items (id, briefing_id, text, position) VALUES (?, ?, ?, ?)');
    items.forEach((text, position) => insert.run(newId(), id, text, position));
  }

  return {
    // 먼저 울릴 것부터
    listOf: userId => all('SELECT * FROM briefings WHERE user_id = ? ORDER BY next_at, created_at', userId).map(toBriefing),
    get(id, userId) {
      const row = one('SELECT * FROM briefings WHERE id = ? AND user_id = ?', id, userId);
      return row ? toBriefing(row) : null;
    },
    create({userId, name, items, nextAt, repeat, now = Date.now()}) {
      return transaction(() => {
        const id = newId();
        run('INSERT INTO briefings (id, user_id, name, next_at, repeat, enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)', id, userId, name, nextAt, repeat ? JSON.stringify(repeat) : null, now);
        putItems(id, items);
        return id;
      });
    },
    // 고치면 다시 켜짐
    update(id, userId, {name, items, nextAt, repeat}) {
      transaction(() => {
        run('UPDATE briefings SET name = ?, next_at = ?, repeat = ?, enabled = 1 WHERE id = ? AND user_id = ?', name, nextAt, repeat ? JSON.stringify(repeat) : null, id, userId);
        putItems(id, items);
      });
    },
    // 켜져 있고 울릴 때가 된 브리핑 (모든 계정)
    due: now => all('SELECT * FROM briefings WHERE enabled = 1 AND next_at <= ? ORDER BY next_at', now).map(toBriefing),
    // 울린 뒤 다음 때로 (sentAt이 null이면 못 보낸 것: 늦음·권한 없음)
    advance(id, {nextAt, sentAt}) {
      run('UPDATE briefings SET next_at = ?, last_sent_at = COALESCE(?, last_sent_at) WHERE id = ?', nextAt, sentAt, id);
    },
    setEnabled(id, userId, enabled, nextAt) {
      run('UPDATE briefings SET enabled = ?, next_at = ? WHERE id = ? AND user_id = ?', enabled ? 1 : 0, nextAt, id, userId);
    },
    setConversation(id, conversationId) {
      run('UPDATE briefings SET conversation_id = ? WHERE id = ?', conversationId, id);
    },
    remove(id) {
      return transaction(() => {
        run('DELETE FROM briefing_items WHERE briefing_id = ?', id);
        return run('DELETE FROM briefings WHERE id = ?', id).changes > 0;
      });
    },
    // 계정 완전 삭제 (이미 트랜잭션 안에서 불림)
    removeUser(userId) {
      run('DELETE FROM briefing_items WHERE briefing_id IN (SELECT id FROM briefings WHERE user_id = ?)', userId);
      run('DELETE FROM briefings WHERE user_id = ?', userId);
    },
  };
}
