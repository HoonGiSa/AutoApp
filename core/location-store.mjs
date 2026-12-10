import {newId} from './db.mjs';

// 위치 사건 SQL: location_events. 이 표의 SQL은 여기만. 좌표는 받지도 저장하지도 않습니다(사건과 구역 이름만).

const KEEP_MS = 30 * 24 * 60 * 60 * 1000; // 30일 지난 사건은 지움
const toEvent = row => ({id: row.id, kind: row.kind, place: row.place, detail: row.detail, at: row.at, receivedAt: row.received_at});

export function createLocationStore(db) {
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);

  return {
    // 같은 사건이 다시 오면(폰이 못 보낸 것을 모아 다시 보낼 때) 넣지 않음 → 새로 넣었으면 true
    add({userId, kind, place = '', detail = '', at, now = Date.now()}) {
      const same = db.prepare('SELECT 1 FROM location_events WHERE user_id = ? AND kind = ? AND place = ? AND at = ?').get(userId, kind, place, at);
      if (same) return false;
      run('INSERT INTO location_events (id, user_id, kind, place, detail, at, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        newId(), userId, kind, String(place).slice(0, 60), String(detail).slice(0, 200), at, now);
      run('DELETE FROM location_events WHERE user_id = ? AND at < ?', userId, now - KEEP_MS);
      return true;
    },
    recent: (userId, limit = 40) => all('SELECT * FROM location_events WHERE user_id = ? ORDER BY at DESC, received_at DESC LIMIT ?', userId, limit).map(toEvent),
    clear: userId => run('DELETE FROM location_events WHERE user_id = ?', userId).changes,
    removeUser: userId => run('DELETE FROM location_events WHERE user_id = ?', userId),
  };
}
