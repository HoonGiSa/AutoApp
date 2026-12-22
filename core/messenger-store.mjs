import {randomBytes} from 'node:crypto';
import {newId} from './db.mjs';

// 하루 메신저(하루와 대화) SQL: chat_conversations(대화 목록) · chat_messages(대화 글) · chat_files(첨부 정보). 이 표들의 SQL은 여기만.
// 첨부 파일 내용은 디스크에 있고(core/hunbis/messenger.mjs가 관리), 여기서는 정보만 다룹니다.
// 글·첨부는 모두 대화(conversationId) 안에 있고, 남의 대화는 user_id로 막습니다.

export const STALE_MS = 10 * 60 * 1000; // 이보다 오래 '답하는 중'이면 서버가 중간에 꺼졌던 것으로 보고 실패로 바꿉니다
export const TITLE_MAX = 40;

const toFile = row => ({id: row.id, name: row.name, mime: row.mime, size: row.size});
const toMessage = (row, files = []) => ({id: row.id, role: row.role, text: row.text, status: row.status, createdAt: row.created_at, files});
const toConversation = row => ({id: row.id, title: row.title, session: row.session, source: row.source || 'app', createdAt: row.created_at, updatedAt: row.updated_at, pending: Boolean(row.pending), pinnedAt: row.pinned_at || null});

// 대화 제목: 첫 줄 앞부분 (글이 없으면 첨부 이름)
export function titleFrom(text, files = []) {
  const line = String(text || '').split('\n').map(l => l.trim()).find(Boolean)?.replace(/\s+/g, ' ') || '';
  const base = line || (files.length ? (files.some(f => f.mime?.startsWith('image/')) ? '사진' : files[0].name) : '새 대화');
  return base.length > TITLE_MAX ? `${base.slice(0, TITLE_MAX - 1)}…` : base;
}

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
    // ── 대화 ──
    // source: app | siri (시리 단축어로 시작한 대화)
    createConversation({userId, title = '새 대화', source = 'app', now = Date.now()}) {
      const id = newId();
      const session = `haru-c-${randomBytes(8).toString('hex')}`; // 오픈클로 대화 이름 (소문자만)
      // title_by 'first': 첫 글 앞부분으로 지은 제목 → 첫 답 뒤에 하루가 알맞게 다시 지음 (core/hunbis/title.mjs)
      run("INSERT INTO chat_conversations (id, user_id, title, session, source, created_at, updated_at, title_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'first')", id, userId, title, session, source, now, now);
      return toConversation({id, title, session, source, created_at: now, updated_at: now});
    },

    // 그 출처(source)로 시작한 대화 중 가장 최근에 글이 오간 것
    latestConversation(userId, source) {
      const row = one('SELECT * FROM chat_conversations WHERE user_id = ? AND source = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1', userId, source);
      return row ? toConversation(row) : null;
    },

    getConversation(userId, id) {
      const row = one('SELECT * FROM chat_conversations WHERE id = ? AND user_id = ?', String(id || ''), userId);
      return row ? toConversation(row) : null;
    },

    // 최근에 글이 오간 대화부터. pending = 하루가 그 대화에서 답하는 중
    listConversations(userId) {
      return all(`SELECT c.*, EXISTS (SELECT 1 FROM chat_messages m WHERE m.conversation_id = c.id AND m.status = 'pending') AS pending
        FROM chat_conversations c WHERE c.user_id = ? ORDER BY c.updated_at DESC, c.rowid DESC`, userId).map(toConversation);
    },

    renameConversation(userId, id, title) {
      return run("UPDATE chat_conversations SET title = ?, title_by = 'user' WHERE id = ? AND user_id = ?", title, id, userId).changes > 0;
    },

    // 목록 맨 위에 고정·풀기 (at: 고정한 시각, null이면 풀기)
    setPinned(userId, id, at) {
      return run('UPDATE chat_conversations SET pinned_at = ? WHERE id = ? AND user_id = ?', at, id, userId).changes > 0;
    },
    pinnedCount(userId) {
      return one('SELECT COUNT(*) AS n FROM chat_conversations WHERE user_id = ? AND pinned_at IS NOT NULL', userId).n;
    },

    // 하루가 지은 제목 넣기: 아직 첫 글 제목 그대로인 대화만 (사람이 이름을 바꿨거나 예전 대화면 안 바꿈)
    setAutoTitle(userId, id, title) {
      return run("UPDATE chat_conversations SET title = ?, title_by = 'ai' WHERE id = ? AND user_id = ? AND title_by = 'first'", title, id, userId).changes > 0;
    },

    // 대화와 그 글·첨부 정보를 지우고, 디스크에서 지울 첨부 id 목록을 돌려줍니다.
    deleteConversation(userId, id) {
      const files = all('SELECT f.id FROM chat_files f JOIN chat_messages m ON m.id = f.message_id WHERE m.conversation_id = ? AND f.user_id = ?', id, userId).map(r => r.id);
      db.exec('BEGIN');
      try {
        run('DELETE FROM chat_files WHERE user_id = ? AND message_id IN (SELECT id FROM chat_messages WHERE conversation_id = ?)', userId, id);
        run('DELETE FROM chat_messages WHERE user_id = ? AND conversation_id = ?', userId, id);
        run('DELETE FROM chat_conversations WHERE user_id = ? AND id = ?', userId, id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return files;
    },

    // ── 글 ──
    addMessage({userId, conversationId, role, text = '', status = 'done', now = Date.now()}) {
      const id = newId();
      run('INSERT INTO chat_messages (id, user_id, conversation_id, role, text, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, userId, conversationId, role, text, status, now);
      run('UPDATE chat_conversations SET updated_at = MAX(updated_at, ?) WHERE id = ?', now, conversationId);
      return toMessage({id, role, text, status, created_at: now});
    },

    // 올리지 않기로 한 글 지우기 (먼저 챙기기에서 하루가 알릴 것이 없다고 답했을 때)
    removeMessage(userId, id) {
      return run('DELETE FROM chat_messages WHERE user_id = ? AND id = ?', userId, id).changes > 0;
    },

    finishMessage(id, {text, status}) {
      run('UPDATE chat_messages SET text = ?, status = ? WHERE id = ?', text, status, id);
    },

    // 뒤에서 올린 글(브리핑·모니터링 결과 — 대화의 오픈클로 세션이 모르는 글) 표시, 아직 하루에게 넘기지 않은 것 목록(오래된 것부터), 넘긴 뒤 지우기
    markApart(id) {
      run('UPDATE chat_messages SET apart = 1 WHERE id = ?', id);
    },
    apartMessages(userId, conversationId, limit = 5) {
      return all("SELECT * FROM chat_messages WHERE user_id = ? AND conversation_id = ? AND apart = 1 AND status = 'done' ORDER BY created_at DESC, rowid DESC LIMIT ?", userId, conversationId, limit)
        .reverse().map(row => toMessage(row));
    },
    clearApart(userId, conversationId, until) {
      run('UPDATE chat_messages SET apart = 0 WHERE user_id = ? AND conversation_id = ? AND apart = 1 AND created_at <= ?', userId, conversationId, until);
    },

    getMessage(userId, id) {
      const row = one('SELECT * FROM chat_messages WHERE id = ? AND user_id = ?', id, userId);
      return row ? toMessage(row, filesOf([row.id]).get(row.id) || []) : null;
    },

    // 한 대화의 최근 글부터 limit개를 시간순으로 (before가 있으면 그 시각 이전 글). 더 이전 글이 있으면 hasMore.
    listMessages(userId, conversationId, {before = null, limit = 50} = {}) {
      const rows = before
        ? all('SELECT * FROM chat_messages WHERE user_id = ? AND conversation_id = ? AND created_at < ? ORDER BY created_at DESC, rowid DESC LIMIT ?', userId, conversationId, before, limit + 1)
        : all('SELECT * FROM chat_messages WHERE user_id = ? AND conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?', userId, conversationId, limit + 1);
      const hasMore = rows.length > limit;
      const page = rows.slice(0, limit).reverse();
      const files = filesOf(page.map(r => r.id));
      return {messages: page.map(row => toMessage(row, files.get(row.id) || [])), hasMore};
    },

    // 하루가 지금 답하고 있는 글 (계정 전체에서 하나, 없으면 null)
    pendingReply(userId, now = Date.now()) {
      store.failStale(now);
      const row = one("SELECT * FROM chat_messages WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1", userId);
      return row ? {...toMessage(row), conversationId: row.conversation_id} : null;
    },

    // 지금 답하는 글까지의 글 count개(시간순, 마지막이 답하는 글). 답하는 사이에 뒤에서 올라온 글(브리핑·모니터링)은 뺌. 답하는 중이 아니면 빈 배열
    turnMessages(userId, conversationId, count) {
      const reply = one("SELECT rowid AS seq, created_at FROM chat_messages WHERE user_id = ? AND conversation_id = ? AND status = 'pending' ORDER BY created_at DESC, rowid DESC LIMIT 1", userId, conversationId);
      if (!reply) return [];
      return all(`SELECT * FROM chat_messages WHERE user_id = ? AND conversation_id = ? AND (created_at, rowid) <= (?, ?)
        ORDER BY created_at DESC, rowid DESC LIMIT ?`, userId, conversationId, reply.created_at, reply.seq, count).reverse().map(row => toMessage(row));
    },

    failStale(now = Date.now()) {
      return run("UPDATE chat_messages SET status = 'error' WHERE status = 'pending' AND created_at < ?", now - STALE_MS).changes;
    },

    // 글 찾기 (한 대화 안): 글자가 들어 있는 글(답하는 중 제외)을 최근 것부터. 검색어의 %·_는 글자 그대로.
    searchMessages(userId, conversationId, query, limit = 200) {
      const pattern = `%${query.replace(/[\\%_]/g, ch => '\\' + ch)}%`;
      return all("SELECT id, created_at FROM chat_messages WHERE user_id = ? AND conversation_id = ? AND status != 'pending' AND text LIKE ? ESCAPE '\\' ORDER BY created_at DESC, rowid DESC LIMIT ?", userId, conversationId, pattern, limit)
        .map(row => ({id: row.id, createdAt: row.created_at}));
    },

    // 지난 대화 찾아보기 (그 계정의 모든 대화, core/hunbis/recall.mjs): 낱말이 모두(all) 또는 하나라도 든 글을 최근 것부터.
    // since ≤ 시각 < until. except {conversationId, since}: 그 대화의 그 시각부터의 글은 뺌(방금 한 질문)
    findMessages(userId, {words = [], all: every = true, since = null, until = null, except = null, limit = 10}) {
      const where = ["m.user_id = ?", "m.status != 'pending'", "m.text != ''"];
      const params = [userId];
      if (since !== null) { where.push('m.created_at >= ?'); params.push(since); }
      if (until !== null) { where.push('m.created_at < ?'); params.push(until); }
      if (except) { where.push('NOT (m.conversation_id = ? AND m.created_at >= ?)'); params.push(except.conversationId, except.since); }
      if (words.length) {
        where.push(`(${words.map(() => "m.text LIKE ? ESCAPE '\\'").join(every ? ' AND ' : ' OR ')})`);
        params.push(...words.map(word => `%${word.replace(/[\\%_]/g, ch => '\\' + ch)}%`));
      }
      const from = `FROM chat_messages m JOIN chat_conversations c ON c.id = m.conversation_id WHERE ${where.join(' AND ')}`;
      return {
        total: one(`SELECT COUNT(*) AS n ${from}`, ...params).n,
        messages: all(`SELECT m.*, c.title ${from} ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`, ...params, limit).map(row => ({...toMessage(row), title: row.title})),
      };
    },
    // 글 하나의 같은 대화 앞뒤 글 count개씩 (시간순)
    messagesAround(userId, id, count) {
      const row = one('SELECT m.rowid AS seq, m.*, c.title FROM chat_messages m JOIN chat_conversations c ON c.id = m.conversation_id WHERE m.id = ? AND m.user_id = ?', id, userId);
      if (!row) return {title: '', before: [], after: []};
      const side = (sign, order) => all(`SELECT * FROM chat_messages WHERE user_id = ? AND conversation_id = ? AND status != 'pending'
        AND (created_at, rowid) ${sign} (?, ?) ORDER BY created_at ${order}, rowid ${order} LIMIT ?`, userId, row.conversation_id, row.created_at, row.seq, count);
      const before = side('<', 'DESC').reverse();
      const after = side('>', 'ASC');
      const files = filesOf([...before, ...after].map(r => r.id));
      const shape = r => toMessage(r, files.get(r.id) || []);
      return {title: row.title, before: before.map(shape), after: after.map(shape)};
    },

    // 서랍용 (한 대화 안): 글에 붙은 첨부(최근 것부터, 보낸 시각 포함)와 최근 글(링크 찾기용)
    sentFiles(userId, conversationId, limit = 500) {
      return all(`SELECT f.*, m.created_at AS sent_at FROM chat_files f JOIN chat_messages m ON m.id = f.message_id
        WHERE f.user_id = ? AND m.conversation_id = ? ORDER BY m.created_at DESC, f.rowid DESC LIMIT ?`, userId, conversationId, limit)
        .map(row => ({...toFile(row), messageId: row.message_id, createdAt: row.sent_at}));
    },
    recentTexts(userId, conversationId, limit = 2000) {
      return all("SELECT id, text, created_at FROM chat_messages WHERE user_id = ? AND conversation_id = ? AND text != '' ORDER BY created_at DESC, rowid DESC LIMIT ?", userId, conversationId, limit)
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
      run('DELETE FROM chat_conversations WHERE user_id = ?', userId);
    },
  };
  return store;
}
