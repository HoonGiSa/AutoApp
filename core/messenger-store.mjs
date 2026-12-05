import {newId} from './db.mjs';

// 하루 메신저(훈비스와 1:1 대화) SQL: chat_messages(대화 글) · chat_files(첨부 정보). 이 표들의 SQL은 여기만.
// 첨부 파일 내용은 디스크에 있고(core/hunbis/messenger.mjs가 관리), 여기서는 정보만 다룹니다.

export const STALE_MS = 10 * 60 * 1000; // 이보다 오래 '답하는 중'이면 서버가 중간에 꺼졌던 것으로 보고 실패로 바꿉니다

const toFile = row => ({id: row.id, name: row.name, mime: row.mime, size: row.size});
const toMessage = (row, files = []) => ({id: row.id, role: row.role, text: row.text, status: row.status, createdAt: row.created_at, files});

export function createMessengerStore(db) {
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const one = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);

  function filesOf(messageIds) {
    if (!messageIds.length) return new Map();
    const rows = all(`SELECT * FROM chat_files WHERE message_id IN (${messageIds.map(() => '?').join(',')}) ORDER BY created_at, rowid`, ...messageIds);
    const map = new Map();
    for (const row of rows) map.set(row.message_id, [...(map.get(row.message_id) || []), toFile(row)]);
    return map;
  }

  const store = {
    addMessage({userId, role, text = '', status = 'done', now = Date.now()}) {
      const id = newId();
      run('INSERT INTO chat_messages (id, user_id, role, text, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, userId, role, text, status, now);
      return toMessage({id, role, text, status, created_at: now});
    },

    finishMessage(id, {text, status}) {
      run('UPDATE chat_messages SET text = ?, status = ? WHERE id = ?', text, status, id);
    },

    getMessage(userId, id) {
      const row = one('SELECT * FROM chat_messages WHERE id = ? AND user_id = ?', id, userId);
      return row ? toMessage(row, filesOf([row.id]).get(row.id) || []) : null;
    },

    // 최근 글부터 limit개를 시간순으로 (before가 있으면 그 시각 이전 글). 더 이전 글이 있으면 hasMore.
    listMessages(userId, {before = null, limit = 50} = {}) {
      const rows = before
        ? all('SELECT * FROM chat_messages WHERE user_id = ? AND created_at < ? ORDER BY created_at DESC, rowid DESC LIMIT ?', userId, before, limit + 1)
        : all('SELECT * FROM chat_messages WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?', userId, limit + 1);
      const hasMore = rows.length > limit;
      const page = rows.slice(0, limit).reverse();
      const files = filesOf(page.map(r => r.id));
      return {messages: page.map(row => toMessage(row, files.get(row.id) || [])), hasMore};
    },

    // 훈비스가 지금 답하고 있는 글 (없으면 null)
    pendingReply(userId, now = Date.now()) {
      store.failStale(now);
      const row = one("SELECT * FROM chat_messages WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1", userId);
      return row ? toMessage(row) : null;
    },

    failStale(now = Date.now()) {
      return run("UPDATE chat_messages SET status = 'error' WHERE status = 'pending' AND created_at < ?", now - STALE_MS).changes;
    },

    // 글 찾기: 글자가 들어 있는 글(답하는 중 제외)을 최근 것부터. 검색어의 %·_는 글자 그대로.
    searchMessages(userId, query, limit = 200) {
      const pattern = `%${query.replace(/[\\%_]/g, ch => '\\' + ch)}%`;
      return all("SELECT id, created_at FROM chat_messages WHERE user_id = ? AND status != 'pending' AND text LIKE ? ESCAPE '\\' ORDER BY created_at DESC, rowid DESC LIMIT ?", userId, pattern, limit)
        .map(row => ({id: row.id, createdAt: row.created_at}));
    },

    // 서랍용: 글에 붙은 첨부(최근 것부터, 보낸 시각 포함)와 최근 글(링크 찾기용)
    sentFiles(userId, limit = 500) {
      return all(`SELECT f.*, m.created_at AS sent_at FROM chat_files f JOIN chat_messages m ON m.id = f.message_id
        WHERE f.user_id = ? ORDER BY m.created_at DESC, f.rowid DESC LIMIT ?`, userId, limit)
        .map(row => ({...toFile(row), messageId: row.message_id, createdAt: row.sent_at}));
    },
    recentTexts(userId, limit = 2000) {
      return all("SELECT id, text, created_at FROM chat_messages WHERE user_id = ? AND text != '' ORDER BY created_at DESC, rowid DESC LIMIT ?", userId, limit)
        .map(row => ({id: row.id, text: row.text, createdAt: row.created_at}));
    },

    // ── 첨부 파일 ──
    addFile({userId, name, mime, size, now = Date.now()}) {
      const id = newId();
      run('INSERT INTO chat_files (id, user_id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, userId, name, mime, size, now);
      return {id, name, mime, size};
    },

    getFile(userId, id) {
      const row = one('SELECT * FROM chat_files WHERE id = ? AND user_id = ?', id, userId);
      return row ? toFile(row) : null;
    },

    unattachedCount: userId => one('SELECT COUNT(*) AS n FROM chat_files WHERE user_id = ? AND message_id IS NULL', userId).n,

    // 아직 글에 붙지 않은 내 파일만 찾습니다 (남의 파일·이미 보낸 파일은 빠짐). 보낸 순서대로.
    pendingFiles(userId, ids) {
      return ids
        .map(id => one('SELECT * FROM chat_files WHERE id = ? AND user_id = ? AND message_id IS NULL', id, userId))
        .filter(Boolean)
        .map(toFile);
    },

    attachFiles(messageId, ids) {
      for (const id of ids) run('UPDATE chat_files SET message_id = ? WHERE id = ? AND message_id IS NULL', messageId, id);
    },

    // 올리고 보내지 않은 채 오래된 파일 (디스크에서 지운 뒤 deleteFile)
    orphanFiles(before) {
      return all('SELECT id, user_id FROM chat_files WHERE message_id IS NULL AND created_at < ?', before).map(r => ({id: r.id, userId: r.user_id}));
    },

    deleteFile: id => run('DELETE FROM chat_files WHERE id = ? AND message_id IS NULL', id).changes > 0,

    // 계정을 지울 때 그 계정의 대화·첨부 정보 전부 (첨부 파일 내용은 messenger.mjs의 removeUploads가 지움)
    removeUser(userId) {
      run('DELETE FROM chat_files WHERE user_id = ?', userId);
      run('DELETE FROM chat_messages WHERE user_id = ?', userId);
    },
  };
  return store;
}
