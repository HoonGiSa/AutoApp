import {newId} from '../../core/db.mjs';

// 캘린더 저장소: calendars · calendar_members · calendar_events · calendar_reminders 표의 SQL은 여기만.
// 권한 검사는 부르는 쪽(index.mjs)이 하고, 여기서는 읽고 쓰기만 합니다.

const parse = (text, fallback) => {
  try { return text ? JSON.parse(text) : fallback; } catch { return fallback; }
};

const toMember = row => ({
  calendarId: row.calendar_id, userId: row.user_id, role: row.role, status: row.status, color: row.color,
  hidden: Boolean(row.hidden), notify: Boolean(row.notify), isDefault: Boolean(row.is_default), invitedBy: row.invited_by, joinedAt: row.joined_at,
});

const toEvent = row => ({
  id: row.id, calendarId: row.calendar_id, title: row.title, allDay: Boolean(row.all_day), startAt: row.start_at, endAt: row.end_at,
  repeat: parse(row.repeat, null), exdates: parse(row.exdates, []), color: row.color, place: row.place, memo: row.memo,
  createdBy: row.created_by, updatedBy: row.updated_by, createdAt: row.created_at, updatedAt: row.updated_at,
});

export function createCalendarStore(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const placeholders = list => list.map(() => '?').join(', ');
  // 이미 트랜잭션 안이면(겹쳐 부름, 계정 삭제 중) 그 안에서 그냥 실행
  function transaction(fn) {
    if (db.isTransaction) return fn();
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const eventFields = event => [event.calendarId, event.title, event.allDay ? 1 : 0, event.startAt, event.endAt,
    event.repeat ? JSON.stringify(event.repeat) : null, event.lastEndAt ?? null, JSON.stringify(event.exdates || []),
    event.color || null, event.place || '', event.memo || ''];

  const store = {
    transaction,

    // ── 캘린더·멤버 ──
    getCalendar: id => one('SELECT * FROM calendars WHERE id = ?', id) || null,
    // 이 사람이 멤버(보는 중·초대받음)인 캘린더들 [{calendar, member}]
    calendarsOf: userId => all(`SELECT c.id, c.name, c.created_by, c.created_at, m.* FROM calendar_members m JOIN calendars c ON c.id = m.calendar_id
      WHERE m.user_id = ? ORDER BY m.joined_at, c.created_at, c.rowid`, userId)
      .map(row => ({calendar: {id: row.id, name: row.name, createdBy: row.created_by, createdAt: row.created_at}, member: toMember(row)})),
    membersOf: calendarId => all("SELECT * FROM calendar_members WHERE calendar_id = ? ORDER BY role = 'owner' DESC, role = 'editor' DESC, joined_at, user_id", calendarId).map(toMember),
    member: (calendarId, userId) => {
      const row = one('SELECT * FROM calendar_members WHERE calendar_id = ? AND user_id = ?', calendarId, userId);
      return row ? toMember(row) : null;
    },

    createCalendar({name, userId, color, isDefault = false, now = Date.now()}) {
      const id = newId();
      transaction(() => {
        run('INSERT INTO calendars (id, name, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', id, name, userId, now, now);
        if (isDefault) run('UPDATE calendar_members SET is_default = 0 WHERE user_id = ?', userId);
        run(`INSERT INTO calendar_members (calendar_id, user_id, role, status, color, is_default, joined_at) VALUES (?, ?, 'owner', 'active', ?, ?, ?)`,
          id, userId, color, isDefault ? 1 : 0, now);
      });
      return id;
    },
    renameCalendar: (id, name, now = Date.now()) => run('UPDATE calendars SET name = ?, updated_at = ? WHERE id = ?', name, now, id),
    deleteCalendar: id => run('DELETE FROM calendars WHERE id = ?', id), // 멤버·일정·알림은 함께 지워짐(ON DELETE CASCADE)

    addMember({calendarId, userId, role, status, color, invitedBy = null, now = Date.now()}) {
      run(`INSERT INTO calendar_members (calendar_id, user_id, role, status, color, invited_by, joined_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        calendarId, userId, role, status, color, invitedBy, now);
    },
    // 사람마다 다른 값(색·숨김·알림)과 권한·상태
    updateMember(calendarId, userId, changes) {
      const columns = {role: 'role', status: 'status', color: 'color', hidden: 'hidden', notify: 'notify', joinedAt: 'joined_at'};
      for (const [key, column] of Object.entries(columns)) {
        if (changes[key] === undefined) continue;
        const value = typeof changes[key] === 'boolean' ? (changes[key] ? 1 : 0) : changes[key];
        run(`UPDATE calendar_members SET ${column} = ? WHERE calendar_id = ? AND user_id = ?`, value, calendarId, userId);
      }
    },
    setDefault(userId, calendarId) {
      transaction(() => {
        run('UPDATE calendar_members SET is_default = 0 WHERE user_id = ?', userId);
        run('UPDATE calendar_members SET is_default = 1 WHERE user_id = ? AND calendar_id = ?', userId, calendarId);
      });
    },
    // 멤버에서 빼면 그 사람의 그 캘린더 일정 알림도 지움
    removeMember(calendarId, userId) {
      transaction(() => {
        run('DELETE FROM calendar_reminders WHERE user_id = ? AND event_id IN (SELECT id FROM calendar_events WHERE calendar_id = ?)', userId, calendarId);
        run('DELETE FROM calendar_members WHERE calendar_id = ? AND user_id = ?', calendarId, userId);
      });
    },

    // ── 일정 ──
    getEvent: id => {
      const row = one('SELECT * FROM calendar_events WHERE id = ?', id);
      return row ? toEvent(row) : null;
    },
    // 캘린더들의 일정 중 [from, to)와 겹칠 수 있는 것 (반복 일정은 원래 일정 하나로, 회차는 recur.mjs가 펼침)
    eventsIn(calendarIds, from, to) {
      if (!calendarIds.length) return [];
      return all(`SELECT * FROM calendar_events WHERE calendar_id IN (${placeholders(calendarIds)})
        AND start_at < ? AND (last_end_at IS NULL OR last_end_at > ?) ORDER BY start_at`, ...calendarIds, to, from).map(toEvent);
    },
    // 제목·장소·메모에서 찾기
    searchEvents(calendarIds, query, limit = 200) {
      if (!calendarIds.length) return [];
      const like = `%${query.replace(/[\\%_]/g, ch => `\\${ch}`)}%`;
      return all(`SELECT * FROM calendar_events WHERE calendar_id IN (${placeholders(calendarIds)})
        AND (title LIKE ? ESCAPE '\\' OR place LIKE ? ESCAPE '\\' OR memo LIKE ? ESCAPE '\\') ORDER BY start_at DESC LIMIT ?`,
      ...calendarIds, like, like, like, limit).map(toEvent);
    },
    insertEvent(event, {userId, now = Date.now()}) {
      const id = newId();
      run(`INSERT INTO calendar_events (calendar_id, title, all_day, start_at, end_at, repeat, last_end_at, exdates, color, place, memo,
        id, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...eventFields(event), id, userId, userId, now, now);
      return id;
    },
    updateEvent(id, event, {userId, now = Date.now()}) {
      run(`UPDATE calendar_events SET calendar_id = ?, title = ?, all_day = ?, start_at = ?, end_at = ?, repeat = ?, last_end_at = ?, exdates = ?,
        color = ?, place = ?, memo = ?, updated_by = ?, updated_at = ? WHERE id = ?`, ...eventFields(event), userId, now, id);
    },
    deleteEvent: id => run('DELETE FROM calendar_events WHERE id = ?', id),

    // ── 알림 (사람마다) ──
    remindersOf(eventIds, userId) {
      if (!eventIds.length) return new Map();
      const rows = all(`SELECT event_id, minutes FROM calendar_reminders WHERE user_id = ? AND event_id IN (${placeholders(eventIds)}) ORDER BY minutes`, userId, ...eventIds);
      const map = new Map();
      for (const row of rows) map.set(row.event_id, [...(map.get(row.event_id) || []), row.minutes]);
      return map;
    },
    setReminders(eventId, userId, minutesList) {
      transaction(() => {
        run('DELETE FROM calendar_reminders WHERE event_id = ? AND user_id = ?', eventId, userId);
        for (const minutes of minutesList) run('INSERT INTO calendar_reminders (event_id, user_id, minutes) VALUES (?, ?, ?)', eventId, userId, minutes);
      });
    },
    // 일정을 나눌 때(이 일정만·이후 일정) 다른 사람들의 알림도 새 일정으로 복사
    copyReminders(fromId, toId) {
      run('INSERT OR IGNORE INTO calendar_reminders (event_id, user_id, minutes) SELECT ?, user_id, minutes FROM calendar_reminders WHERE event_id = ?', toId, fromId);
    },
    // 알림을 보낼 수도 있는 것 전부 (일정·받는 사람이 그 캘린더를 보는 중일 때만)
    activeReminders: () => all(`SELECT r.user_id, r.minutes, r.last_sent_for, e.* FROM calendar_reminders r
      JOIN calendar_events e ON e.id = r.event_id
      JOIN calendar_members m ON m.calendar_id = e.calendar_id AND m.user_id = r.user_id AND m.status = 'active'`)
      .map(row => ({userId: row.user_id, minutes: row.minutes, lastSentFor: row.last_sent_for, event: toEvent(row)})),
    markReminderSent: (eventId, userId, minutes, occurrence) =>
      run('UPDATE calendar_reminders SET last_sent_for = ? WHERE event_id = ? AND user_id = ? AND minutes = ?', occurrence, eventId, userId, minutes),

    // 계정을 완전히 지울 때 (계정 삭제 트랜잭션 안에서): 그 사람 멤버·알림을 지우고,
    // 남은 사람이 없는 캘린더는 지우고, 관리자가 없어진 캘린더는 가장 먼저 들어온 사람을 관리자로.
    removeUser(userId) {
      const calendarIds = all('SELECT calendar_id FROM calendar_members WHERE user_id = ?', userId).map(r => r.calendar_id);
      run('DELETE FROM calendar_reminders WHERE user_id = ?', userId);
      run('DELETE FROM calendar_members WHERE user_id = ?', userId);
      for (const id of calendarIds) store.settleCalendar(id);
      run('UPDATE calendar_events SET created_by = NULL WHERE created_by = ?', userId);
      run('UPDATE calendar_events SET updated_by = NULL WHERE updated_by = ?', userId);
      run('UPDATE calendar_members SET invited_by = NULL WHERE invited_by = ?', userId);
      run('UPDATE calendars SET created_by = NULL WHERE created_by = ?', userId);
    },
    // 누가 나간 뒤 정리: 보는 사람이 없으면 캘린더 삭제, 관리자가 없으면 편집자 먼저·오래된 사람 순으로 관리자
    settleCalendar(calendarId) {
      const members = store.membersOf(calendarId).filter(m => m.status === 'active');
      if (!members.length) return run('DELETE FROM calendars WHERE id = ?', calendarId);
      if (!members.some(m => m.role === 'owner')) {
        run("UPDATE calendar_members SET role = 'owner' WHERE calendar_id = ? AND user_id = ?", calendarId, members[0].userId);
      }
    },
  };
  return store;
}
