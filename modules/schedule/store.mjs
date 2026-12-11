import {newId} from '../../core/db.mjs';

// 예약 저장소: schedules 표의 SQL은 여기만. 권한·규칙 검사는 service.mjs가 합니다.

const parse = text => {
  try { return text ? JSON.parse(text) : null; } catch { return null; }
};

const toSchedule = row => ({
  id: row.id, userId: row.user_id, kind: row.kind, text: row.text, nextAt: row.next_at, repeat: parse(row.repeat),
  enabled: Boolean(row.enabled), lastSentAt: row.last_sent_at, createdAt: row.created_at,
});

export function createScheduleStore(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  return {
    // 울릴 예약이 먼저, 끝난 것(next_at 없음)은 뒤에
    listOf: userId => all('SELECT * FROM schedules WHERE user_id = ? ORDER BY next_at IS NULL, next_at, created_at', userId).map(toSchedule),
    get(id, userId) {
      const row = one('SELECT * FROM schedules WHERE id = ? AND user_id = ?', id, userId);
      return row ? toSchedule(row) : null;
    },
    // 아직 울릴 것이 남은 예약 수 (꺼 둔 반복 예약 포함)
    countOpen: userId => one('SELECT COUNT(*) AS n FROM schedules WHERE user_id = ? AND next_at IS NOT NULL', userId).n,
    create({userId, kind, text, nextAt, repeat, now = Date.now()}) {
      const id = newId();
      run('INSERT INTO schedules (id, user_id, kind, text, next_at, repeat, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
        id, userId, kind, text, nextAt, repeat ? JSON.stringify(repeat) : null, now);
      return id;
    },
    // 켜져 있고 울릴 때가 된 예약 (모든 계정)
    due: now => all('SELECT * FROM schedules WHERE enabled = 1 AND next_at IS NOT NULL AND next_at <= ? ORDER BY next_at', now).map(toSchedule),
    // 울린 뒤: 다음 때로 넘기거나(nextAt), 한 번짜리는 끝냄(nextAt null → 꺼짐). sentAt이 null이면 못 보낸 것(늦음·권한 없음)
    advance(id, {nextAt, sentAt}) {
      run('UPDATE schedules SET next_at = ?, enabled = CASE WHEN ? IS NULL THEN 0 ELSE enabled END, last_sent_at = COALESCE(?, last_sent_at) WHERE id = ?',
        nextAt, nextAt, sentAt, id);
    },
    update(id, userId, {text, nextAt, repeat}) {
      run('UPDATE schedules SET text = ?, next_at = ?, repeat = ?, enabled = 1 WHERE id = ? AND user_id = ?', text, nextAt, repeat ? JSON.stringify(repeat) : null, id, userId);
    },
    setEnabled(id, userId, enabled, nextAt) {
      run('UPDATE schedules SET enabled = ?, next_at = ? WHERE id = ? AND user_id = ?', enabled ? 1 : 0, nextAt, id, userId);
    },
    remove: (id, userId) => run('DELETE FROM schedules WHERE id = ? AND user_id = ?', id, userId).changes > 0,
    // 끝난 한 번짜리는 하루 보여 주고 지움
    purgeDone: before => run('DELETE FROM schedules WHERE next_at IS NULL AND COALESCE(last_sent_at, created_at) < ?', before).changes,
    removeUser: userId => run('DELETE FROM schedules WHERE user_id = ?', userId),
  };
}
