import {newId} from './db.mjs';

// 메일 연결 저장소: mail_accounts 표의 SQL은 여기만. secret(암호화된 앱 비밀번호)은 메일 서비스(core/mail/service.mjs)만 꺼내 씁니다.
const toBox = row => ({id: row.id, userId: row.user_id, provider: row.provider, address: row.address, createdAt: row.created_at, checkedAt: row.checked_at});

export function createMailStore(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  return {
    listOf: userId => all('SELECT * FROM mail_accounts WHERE user_id = ? ORDER BY created_at, rowid', userId).map(toBox),
    get(id, userId) {
      const row = one('SELECT * FROM mail_accounts WHERE id = ? AND user_id = ?', id, userId);
      return row ? toBox(row) : null;
    },
    secretOf: (id, userId) => one('SELECT secret FROM mail_accounts WHERE id = ? AND user_id = ?', id, userId)?.secret || null,
    // 같은 주소를 다시 연결하면 비밀번호만 바꿈
    save({userId, provider, address, secret, now = Date.now()}) {
      const old = one('SELECT id FROM mail_accounts WHERE user_id = ? AND address = ?', userId, address);
      if (old) {
        run('UPDATE mail_accounts SET provider = ?, secret = ?, checked_at = ? WHERE id = ?', provider, secret, now, old.id);
        return old.id;
      }
      const id = newId();
      run('INSERT INTO mail_accounts (id, user_id, provider, address, secret, created_at, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, userId, provider, address, secret, now, now);
      return id;
    },
    touch: (id, now = Date.now()) => { run('UPDATE mail_accounts SET checked_at = ? WHERE id = ?', now, id); },
    remove: (id, userId) => run('DELETE FROM mail_accounts WHERE id = ? AND user_id = ?', id, userId).changes > 0,
    // 계정을 완전히 지울 때 (같은 트랜잭션 안)
    removeUser: userId => { run('DELETE FROM mail_accounts WHERE user_id = ?', userId); },
  };
}
