import {newId} from './db.mjs';

// 미니앱 저장소: mini_apps·mini_versions·mini_members·mini_alarms·mini_quiet·mini_grants·mini_ai_uses 표의 SQL은 여기만. 규칙·권한 검사는 core/hunbis/mini.mjs가 합니다.

// 종류별로 남기는 되돌리기 수 (하루가 내용을 자주 써도 앱을 고치기 전 것이 밀려나지 않게 따로 셈)
const KEEP = {edit: 10, write: 5, restore: 3};

export function createMiniStore(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const parse = text => { try { return JSON.parse(text); } catch { return null; } };
  const meta = row => ({id: row.id, userId: row.user_id, name: row.name, about: row.about, emoji: row.emoji, hue: row.hue, guide: row.guide, rev: row.rev, copyOk: Boolean(row.copy_ok), together: row.together ? parse(row.together) : null, createdAt: row.created_at, updatedAt: row.updated_at});
  const JOINED = "SELECT app_id FROM mini_members WHERE user_id = ? AND status = 'joined'";

  const alarm = row => ({id: row.id, appId: row.app_id, userId: row.user_id, spec: row.spec, nextAt: row.next_at});

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  // 지금 모습을 되돌리기로 남김 (부르는 쪽이 트랜잭션 안에서)
  function snapshot(id, kind, note, now) {
    run(`INSERT INTO mini_versions (id, app_id, kind, note, name, about, emoji, hue, guide, html, data, together, created_at)
      SELECT ?, id, ?, ?, name, about, emoji, hue, guide, html, data, together, ? FROM mini_apps WHERE id = ?`, newId(), kind, note, now, id);
    run(`DELETE FROM mini_versions WHERE app_id = ? AND kind = ? AND id NOT IN
      (SELECT id FROM mini_versions WHERE app_id = ? AND kind = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`, id, kind, id, kind, KEEP[kind] || 3);
  }

  return {
    // 내가 만든 앱과 함께 쓰는 앱
    list: userId => all(`SELECT id, user_id, name, about, emoji, hue, guide, rev, copy_ok, together, created_at, updated_at FROM mini_apps WHERE user_id = ? OR id IN (${JOINED}) ORDER BY updated_at DESC`, userId, userId).map(meta),
    // 만들었거나 함께 쓰는 사람만 (만든 사람만 할 수 있는 일은 부르는 쪽이 app.userId로 검사)
    get(id, userId) {
      const row = one(`SELECT * FROM mini_apps WHERE id = ? AND (user_id = ? OR id IN (${JOINED}))`, String(id || ''), userId, userId);
      return row ? {...meta(row), html: row.html, data: parse(row.data)} : null;
    },
    // 누구의 앱이든 (서버가 스스로 하는 일: 때가 된 알림)
    find(id) { const row = one('SELECT * FROM mini_apps WHERE id = ?', id); return row ? {...meta(row), html: row.html, data: parse(row.data)} : null; },
    count: userId => one('SELECT count(*) n FROM mini_apps WHERE user_id = ?', userId).n,
    create({userId, name, about, emoji, hue, guide, html, together = null, data = null, now = Date.now()}) {
      const id = newId();
      run('INSERT INTO mini_apps (id, user_id, name, about, emoji, hue, guide, html, data, together, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, userId, name, about, emoji, hue, guide, html, JSON.stringify(data), together && JSON.stringify(together), now, now);
      return id;
    },
    // 앱 고치기: 바꾸기 전 모습을 남기고 새 화면으로. 내용은 그대로
    edit(id, {name, about, emoji, hue, guide, html, together = null, note = '', now = Date.now()}) {
      transaction(() => {
        snapshot(id, 'edit', note, now);
        run('UPDATE mini_apps SET name = ?, about = ?, emoji = ?, hue = ?, guide = ?, html = ?, together = ?, rev = rev + 1, updated_at = ? WHERE id = ?', name, about, emoji, hue, guide, html, together && JSON.stringify(together), now, id);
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
        run('UPDATE mini_apps SET name = ?, about = ?, emoji = ?, hue = ?, guide = ?, html = ?, data = ?, together = ?, rev = rev + 1, updated_at = ? WHERE id = ?',
          version.name, version.about, version.emoji, version.hue, version.guide, version.html, version.data, version.together, now, id);
        return true;
      });
    },
    remove: id => run('DELETE FROM mini_apps WHERE id = ?', id).changes > 0,

    // ── 같이 쓰기 ──
    members: id => all('SELECT user_id, status, created_at, joined_at FROM mini_members WHERE app_id = ? ORDER BY joined_at = 0, joined_at, created_at', id)
      .map(row => ({userId: row.user_id, status: row.status, createdAt: row.created_at, joinedAt: row.joined_at})),
    invites: userId => all("SELECT a.* FROM mini_apps a JOIN mini_members m ON m.app_id = a.id WHERE m.user_id = ? AND m.status = 'invited' ORDER BY m.created_at", userId).map(meta),
    addMember(id, userId, now) { run("INSERT INTO mini_members (app_id, user_id, status, created_at) VALUES (?, ?, 'invited', ?)", id, userId, now); },
    joinMember(id, userId, now) { run("UPDATE mini_members SET status = 'joined', joined_at = ? WHERE app_id = ? AND user_id = ? AND status = 'invited'", now, id, userId); },
    removeMember(id, userId) {
      for (const table of ['mini_alarms', 'mini_quiet', 'mini_grants']) run(`DELETE FROM ${table} WHERE app_id = ? AND user_id = ?`, id, userId);
      return run('DELETE FROM mini_members WHERE app_id = ? AND user_id = ?', id, userId).changes > 0;
    },
    setCopyOk(id, yes) { run('UPDATE mini_apps SET copy_ok = ? WHERE id = ?', yes ? 1 : 0, id); },
    handOver(id, userId) {
      run('DELETE FROM mini_members WHERE app_id = ? AND user_id = ?', id, userId);
      run('UPDATE mini_apps SET user_id = ? WHERE id = ?', userId, id);
    },
    // ── 알림 (userId null: 함께 쓰는 모두의 것) ──
    alarms: (id, userId) => all('SELECT * FROM mini_alarms WHERE app_id = ? AND user_id IS ? ORDER BY next_at', id, userId).map(alarm),
    dueAlarms: t => all('SELECT * FROM mini_alarms WHERE next_at <= ? ORDER BY next_at', t).map(alarm),
    addAlarm({appId, userId, spec, nextAt}) { run('INSERT INTO mini_alarms (id, app_id, user_id, spec, next_at) VALUES (?, ?, ?, ?, ?)', newId(), appId, userId, spec, nextAt); },
    alarmsOf: id => all('SELECT * FROM mini_alarms WHERE app_id = ?', id).map(alarm),
    advanceAlarm(id, nextAt) { run('UPDATE mini_alarms SET next_at = ? WHERE id = ?', nextAt, id); },
    removeAlarm(id) { run('DELETE FROM mini_alarms WHERE id = ?', id); },
    clearAlarms(appId) { run('DELETE FROM mini_alarms WHERE app_id = ?', appId); },
    quiet(id, userId) { const row = one('SELECT changes, alarms FROM mini_quiet WHERE app_id = ? AND user_id = ?', id, userId); return {changes: Boolean(row?.changes), alarms: Boolean(row?.alarms)}; },
    setQuiet(id, userId, {changes, alarms}) {
      run('INSERT INTO mini_quiet (app_id, user_id, changes, alarms) VALUES (?, ?, ?, ?) ON CONFLICT (app_id, user_id) DO UPDATE SET changes = excluded.changes, alarms = excluded.alarms', id, userId, changes ? 1 : 0, alarms ? 1 : 0);
    },
    // ── 하루 자료를 봐도 되는지 {calendar?, transit?, share?} (없으면 아직 안 물음) ──
    grants: (id, userId) => Object.fromEntries(all('SELECT what, allowed FROM mini_grants WHERE app_id = ? AND user_id = ?', id, userId).map(row => [row.what, Boolean(row.allowed)])),
    setGrant(id, userId, what, allowed) { run('INSERT INTO mini_grants (app_id, user_id, what, allowed) VALUES (?, ?, ?, ?) ON CONFLICT (app_id, user_id, what) DO UPDATE SET allowed = excluded.allowed', id, userId, what, allowed ? 1 : 0); },
    // ── 앱 안에서 AI를 쓴 횟수 ──
    aiUses: (userId, day) => all('SELECT app_id, count FROM mini_ai_uses WHERE user_id = ? AND day = ?', userId, day).map(row => ({appId: row.app_id, count: row.count})),
    addAiUse(userId, appId, day) {
      run('DELETE FROM mini_ai_uses WHERE user_id = ? AND day < ?', userId, day);
      run('INSERT INTO mini_ai_uses (user_id, app_id, day, count) VALUES (?, ?, ?, 1) ON CONFLICT (user_id, app_id, day) DO UPDATE SET count = count + 1', userId, appId, day);
    },
    // 계정 완전 삭제 (이미 트랜잭션 안에서 불림)
    removeUser(userId) {
      run('DELETE FROM mini_alarms WHERE user_id = ?', userId);
      run('DELETE FROM mini_quiet WHERE user_id = ?', userId);
      run('DELETE FROM mini_grants WHERE user_id = ?', userId);
      run('DELETE FROM mini_ai_uses WHERE user_id = ?', userId);
      run('DELETE FROM mini_members WHERE user_id = ?', userId);
      run('DELETE FROM mini_apps WHERE user_id = ?', userId);
    },
  };
}
