import {newId} from './db.mjs';

// 미니앱 저장소: mini_apps·mini_versions 표의 SQL은 여기만. 규칙·권한 검사는 core/hunbis/mini.mjs가 합니다.

// 종류별로 남기는 되돌리기 수 (하루가 내용을 자주 써도 앱을 고치기 전 것이 밀려나지 않게 따로 셈)
const KEEP = {edit: 10, write: 5, restore: 3};

export function createMiniStore(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const parse = text => { try { return JSON.parse(text); } catch { return null; } };
  const meta = row => ({id: row.id, userId: row.user_id, name: row.name, about: row.about, emoji: row.emoji, hue: row.hue, guide: row.guide, rev: row.rev, createdAt: row.created_at, updatedAt: row.updated_at});

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  // 지금 모습을 되돌리기로 남김 (부르는 쪽이 트랜잭션 안에서)
  function snapshot(id, kind, note, now) {
    run(`INSERT INTO mini_versions (id, app_id, kind, note, name, about, emoji, hue, guide, html, data, created_at)
      SELECT ?, id, ?, ?, name, about, emoji, hue, guide, html, data, ? FROM mini_apps WHERE id = ?`, newId(), kind, note, now, id);
    run(`DELETE FROM mini_versions WHERE app_id = ? AND kind = ? AND id NOT IN
      (SELECT id FROM mini_versions WHERE app_id = ? AND kind = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`, id, kind, id, kind, KEEP[kind] || 3);
  }

  return {
    list: userId => all('SELECT id, user_id, name, about, emoji, hue, guide, rev, created_at, updated_at FROM mini_apps WHERE user_id = ? ORDER BY updated_at DESC', userId).map(meta),
    get(id, userId) {
      const row = one('SELECT * FROM mini_apps WHERE id = ? AND user_id = ?', String(id || ''), userId);
      return row ? {...meta(row), html: row.html, data: parse(row.data)} : null;
    },
    count: userId => one('SELECT count(*) n FROM mini_apps WHERE user_id = ?', userId).n,
    create({userId, name, about, emoji, hue, guide, html, data = null, now = Date.now()}) {
      const id = newId();
      run('INSERT INTO mini_apps (id, user_id, name, about, emoji, hue, guide, html, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, userId, name, about, emoji, hue, guide, html, JSON.stringify(data), now, now);
      return id;
    },
    // 앱 고치기: 바꾸기 전 모습을 남기고 새 화면으로. 내용은 그대로
    edit(id, {name, about, emoji, hue, guide, html, note = '', now = Date.now()}) {
      transaction(() => {
        snapshot(id, 'edit', note, now);
        run('UPDATE mini_apps SET name = ?, about = ?, emoji = ?, hue = ?, guide = ?, html = ?, rev = rev + 1, updated_at = ? WHERE id = ?', name, about, emoji, hue, guide, html, now, id);
      });
    },
    // 내용 저장. note가 있으면(하루가 씀) 바꾸기 전 모습을 남김 → 새 rev
    saveData(id, value, {note = null, now = Date.now()} = {}) {
      return transaction(() => {
        if (note !== null) snapshot(id, 'write', note, now);
        run('UPDATE mini_apps SET data = ?, rev = rev + 1, updated_at = ? WHERE id = ?', JSON.stringify(value), now, id);
        return one('SELECT rev FROM mini_apps WHERE id = ?', id).rev;
      });
    },
    versions: id => all('SELECT id, kind, note, name, created_at FROM mini_versions WHERE app_id = ? ORDER BY created_at DESC, rowid DESC', id)
      .map(row => ({id: row.id, kind: row.kind, note: row.note, name: row.name, createdAt: row.created_at})),
    // 화면과 내용을 함께 그때로. 되돌리기 전 모습도 남겨 다시 돌아올 수 있음
    restore(id, versionId, now = Date.now()) {
      return transaction(() => {
        const version = one('SELECT * FROM mini_versions WHERE id = ? AND app_id = ?', String(versionId || ''), id);
        if (!version) return false;
        snapshot(id, 'restore', '', now);
        run('UPDATE mini_apps SET name = ?, about = ?, emoji = ?, hue = ?, guide = ?, html = ?, data = ?, rev = rev + 1, updated_at = ? WHERE id = ?',
          version.name, version.about, version.emoji, version.hue, version.guide, version.html, version.data, now, id);
        return true;
      });
    },
    remove: id => run('DELETE FROM mini_apps WHERE id = ?', id).changes > 0,
    // 계정 완전 삭제 (이미 트랜잭션 안에서 불림)
    removeUser(userId) { run('DELETE FROM mini_apps WHERE user_id = ?', userId); },
  };
}
