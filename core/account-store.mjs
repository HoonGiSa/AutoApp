import {createHash, randomBytes} from 'node:crypto';
import {newId} from './db.mjs';

// 계정·로그인 방법·가입 허용 목록·로그인 세션·기능 권한·사용 기록을 다루는 저장소입니다.
// 이 표들의 SQL은 이 파일에만 둡니다 (AGENTS.md 데이터 규칙). 화면·API 코드는 아래 함수만 부릅니다.
// 시간은 모두 UTC 밀리초 정수(now 인자로 바꿀 수 있어 테스트가 시간을 정할 수 있음).

export const ROLES = ['admin', 'member'];
export const STATUSES = ['active', 'disabled'];
export const SESSION_DAYS = 90; // 마지막 사용 후 90일 지나면 다시 로그인
const DAY = 24 * 60 * 60 * 1000;
const TOUCH_EVERY = 10 * 60 * 1000; // 세션 '마지막 사용'은 10분에 한 번만 기록

// 로그인 쿠키 원문은 저장하지 않고 SHA-256 해시만 둡니다 (DB가 새어도 로그인 상태를 훔칠 수 없게).
export const hashToken = token => createHash('sha256').update(token).digest('base64url');
export const NAME_MAX = 20;
export const cleanName = name => (typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '');
export const validName = name => cleanName(name).length >= 1 && cleanName(name).length <= NAME_MAX;
export const cleanEmail = email => (typeof email === 'string' ? email.trim().toLowerCase() : '');
export const validEmail = email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail(email)) && cleanEmail(email).length <= 254;

const PROVIDER_NAMES = {google: '구글'};

export function createAccountStore(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  function transaction(fn) {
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

  const features = userId => all('SELECT feature FROM user_features WHERE user_id = ? ORDER BY feature', userId).map(r => r.feature);

  function account(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      status: row.status,
      features: features(row.id),
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at,
      welcomed: row.welcomed_at !== null,
    };
  }

  const loginMethod = row => ({
    id: row.id,
    provider: row.provider,
    providerName: PROVIDER_NAMES[row.provider] || row.provider,
    label: row.email || row.subject, // 알아볼 수 있는 이름: 구글은 이메일 (나중에 패스키는 기기 이름 등)
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  });

  function setFeatures(userId, list, grantedBy, now) {
    run('DELETE FROM user_features WHERE user_id = ?', userId);
    const insert = db.prepare('INSERT INTO user_features (user_id, feature, granted_by, granted_at) VALUES (?, ?, ?, ?)');
    for (const feature of new Set(list)) insert.run(userId, feature, grantedBy, now);
  }

  const activeAdmins = () => one("SELECT count(*) n FROM users WHERE role = 'admin' AND status = 'active'").n;

  return {
    // ── 사용 기록 ──
    audit({userId = null, via = 'web', action, detail = null, now = Date.now()}) {
      run('INSERT INTO audit_log (at, user_id, via, action, detail) VALUES (?, ?, ?, ?, ?)',
        now, userId, via, action, detail === null ? null : JSON.stringify(detail));
    },

    // ── 계정 ──
    getAccount: id => account(one('SELECT * FROM users WHERE id = ?', id)),
    getAccountByEmail: email => account(one('SELECT * FROM users WHERE email = ?', cleanEmail(email))),

    // 로그인 방법(구글 sub 등)으로 계정 찾기
    findByLogin(provider, subject) {
      const row = one('SELECT u.*, m.id AS method_id FROM login_methods m JOIN users u ON u.id = m.user_id WHERE m.provider = ? AND m.subject = ?', provider, subject);
      return row ? {account: account(row), methodId: row.method_id} : null;
    },

    // 처음 로그인: 계정 + 로그인 방법 + 기능 권한을 한 번에 만듭니다. 초대가 있으면 받은 것으로 표시합니다.
    createAccount({email, name, role, features: list = [], provider, subject, loginEmail = email, now = Date.now()}) {
      return transaction(() => {
        const id = newId();
        run('INSERT INTO users (id, email, name, role, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)',
          id, cleanEmail(email), cleanName(name).slice(0, NAME_MAX) || cleanEmail(email).split('@')[0].slice(0, NAME_MAX), role, now, now);
        run('INSERT INTO login_methods (id, user_id, provider, subject, email, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          newId(), id, provider, subject, loginEmail, now, now);
        setFeatures(id, list, null, now);
        run('UPDATE invites SET accepted_user_id = ?, accepted_at = ? WHERE email = ? AND accepted_user_id IS NULL', id, now, cleanEmail(email));
        return account(one('SELECT * FROM users WHERE id = ?', id));
      });
    },

    recordLogin(userId, methodId, loginEmail, now = Date.now()) {
      run('UPDATE users SET last_login_at = ? WHERE id = ?', now, userId);
      run('UPDATE login_methods SET last_used_at = ?, email = ? WHERE id = ?', now, loginEmail, methodId);
    },

    setName(userId, name) {
      if (!validName(name)) throw new Error(`이름은 1~${NAME_MAX}글자로 적어 주세요.`);
      run('UPDATE users SET name = ? WHERE id = ?', cleanName(name), userId);
    },

    finishWelcome(userId, name, now = Date.now()) {
      this.setName(userId, name);
      run('UPDATE users SET welcomed_at = ? WHERE id = ?', now, userId);
    },

    // 관리자 목록. query: 이름·이메일 검색어, filter: 'all' | 'admin' | 'disabled'
    listAccounts({query = '', filter = 'all'} = {}) {
      const q = `%${query.trim().toLowerCase()}%`;
      const where = filter === 'admin' ? "AND role = 'admin'" : filter === 'disabled' ? "AND status = 'disabled'" : '';
      return all(`SELECT * FROM users WHERE (lower(name) LIKE ? OR lower(email) LIKE ?) ${where} ORDER BY created_at`, q, q).map(account);
    },

    summary() {
      const row = one(`SELECT count(*) total, sum(status = 'active') active, sum(status = 'disabled') disabled, sum(role = 'admin') admins FROM users`);
      return {total: row.total, active: row.active || 0, disabled: row.disabled || 0, admins: row.admins || 0};
    },

    // 관리자가 바꾸는 것: 역할·상태·기능 권한. 사용 중인 관리자가 한 명도 안 남게 되면 거절합니다.
    // 정지하면 그 계정의 모든 로그인을 끊습니다.
    updateAccount(id, {role, status, features: list}, {by, now = Date.now()} = {}) {
      return transaction(() => {
        const before = one('SELECT * FROM users WHERE id = ?', id);
        if (!before) throw new Error('계정을 찾을 수 없어요.');
        const next = {role: role ?? before.role, status: status ?? before.status};
        if (!ROLES.includes(next.role) || !STATUSES.includes(next.status)) throw new Error('계정 설정 값이 올바르지 않아요.');
        run('UPDATE users SET role = ?, status = ? WHERE id = ?', next.role, next.status, id);
        if (!activeAdmins()) throw new Error('사용 중인 관리자가 최소 한 명은 있어야 해요.');
        if (list) setFeatures(id, list, by, now);
        if (next.status === 'disabled') run('DELETE FROM sessions WHERE user_id = ?', id);
        return account(one('SELECT * FROM users WHERE id = ?', id));
      });
    },

    // 계정을 완전히 지웁니다. 실수를 막으려고 정지된 계정만, 자기 자신은 못 지움.
    // cleanup(id): 같은 묶음(트랜잭션) 안에서 다른 저장소의 그 계정 데이터(대화·저장 값 등)를 먼저 지우는 함수들.
    // 그 계정의 초대도 지워서(다시 초대해야 들어올 수 있음), 사용 기록은 남기되 누구였는지는 비웁니다.
    deleteAccount(id, {by, cleanup = []} = {}) {
      return transaction(() => {
        const target = account(one('SELECT * FROM users WHERE id = ?', id));
        if (!target) throw new Error('계정을 찾을 수 없어요.');
        if (id === by) throw new Error('자기 계정은 지울 수 없어요.');
        if (target.status !== 'disabled') throw new Error('먼저 계정을 정지한 뒤에 지울 수 있어요.');
        for (const fn of cleanup) fn(id);
        run('DELETE FROM sessions WHERE user_id = ?', id);
        run('DELETE FROM device_tokens WHERE user_id = ?', id);
        run('DELETE FROM login_methods WHERE user_id = ?', id);
        run('DELETE FROM user_features WHERE user_id = ?', id);
        run('UPDATE user_features SET granted_by = NULL WHERE granted_by = ?', id);
        run('DELETE FROM invites WHERE accepted_user_id = ? OR email = ?', id, target.email);
        run('UPDATE invites SET invited_by = NULL WHERE invited_by = ?', id);
        run('UPDATE audit_log SET user_id = NULL WHERE user_id = ?', id);
        run('DELETE FROM users WHERE id = ?', id);
        return target;
      });
    },

    // 관리자가 지운 계정 목록 [{id, name}] (사용 기록에서, 훈비스 동기화가 오픈클로 비서를 지울 때 씀)
    deletedAccounts() {
      return all("SELECT detail FROM audit_log WHERE action = 'admin.account.delete' ORDER BY at").map(r => {
        try { const d = JSON.parse(r.detail); return {id: String(d.target), name: String(d.name ?? '')}; } catch { return null; }
      }).filter(d => d && d.id && !one('SELECT 1 FROM users WHERE id = ?', d.id));
    },

    // ── 로그인 방법 ──
    listLoginMethods: userId => all('SELECT * FROM login_methods WHERE user_id = ? ORDER BY created_at', userId).map(loginMethod),

    // 연결 끊기. 본인이 끊을 때는 마지막 하나를 끊을 수 없습니다 (다시 들어올 방법이 없어지므로).
    // 관리자가 끊을 때는 마지막 하나도 끊을 수 있고, 그 계정은 로그인할 수 없게 됩니다.
    unlinkLoginMethod(userId, methodId, {keepLast = true} = {}) {
      return transaction(() => {
        const method = one('SELECT * FROM login_methods WHERE id = ? AND user_id = ?', methodId, userId);
        if (!method) throw new Error('로그인 방법을 찾을 수 없어요.');
        const count = one('SELECT count(*) n FROM login_methods WHERE user_id = ?', userId).n;
        if (keepLast && count <= 1) throw new Error('마지막 로그인 방법은 끊을 수 없어요.');
        run('DELETE FROM login_methods WHERE id = ?', methodId);
        if (count <= 1) run('DELETE FROM sessions WHERE user_id = ?', userId); // 들어올 방법이 없으면 로그인도 끊음
        return loginMethod(method);
      });
    },

    // ── 가입 허용 목록 ──
    listInvites: () => all('SELECT i.*, u.name AS accepted_name FROM invites i LEFT JOIN users u ON u.id = i.accepted_user_id ORDER BY i.created_at DESC')
      .map(r => ({email: r.email, role: r.role, createdAt: r.created_at, acceptedAt: r.accepted_at, acceptedName: r.accepted_name})),
    getInvite: email => one('SELECT * FROM invites WHERE email = ? AND accepted_user_id IS NULL', cleanEmail(email)) || null,

    addInvite({email, role = 'member', by, now = Date.now()}) {
      if (!validEmail(email)) throw new Error('이메일 주소를 확인해 주세요.');
      if (!ROLES.includes(role)) throw new Error('역할 값이 올바르지 않아요.');
      if (one('SELECT 1 FROM users WHERE email = ?', cleanEmail(email))) throw new Error('이미 가입한 이메일이에요.');
      run(`INSERT INTO invites (email, role, invited_by, created_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(email) DO UPDATE SET role = excluded.role, invited_by = excluded.invited_by, created_at = excluded.created_at`,
      cleanEmail(email), role, by, now);
    },

    removeInvite(email) {
      const result = run('DELETE FROM invites WHERE email = ? AND accepted_user_id IS NULL', cleanEmail(email));
      if (!result.changes) throw new Error('가입 전인 초대만 지울 수 있어요.');
    },

    // ── 로그인 세션 ──
    // 쿠키에 넣을 원문을 돌려줍니다. DB에는 해시만 저장합니다.
    createSession(userId, userAgent = '', now = Date.now()) {
      const token = randomBytes(32).toString('base64url');
      run('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
        hashToken(token), userId, now, now + SESSION_DAYS * DAY, now, String(userAgent).slice(0, 300));
      return token;
    },

    // 쿠키 원문으로 세션과 계정을 찾습니다. 만료·정지 계정이면 null. 쓸 때마다 만료일을 90일 뒤로 늦춥니다(10분에 한 번 기록).
    findSession(token, now = Date.now()) {
      if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
      const id = hashToken(token);
      const row = one('SELECT s.id AS session_id, s.expires_at, s.last_seen_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?', id);
      if (!row) return null;
      if (row.expires_at <= now || row.status !== 'active') {
        run('DELETE FROM sessions WHERE id = ?', id);
        return null;
      }
      if (now - row.last_seen_at > TOUCH_EVERY) {
        run('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?', now, now + SESSION_DAYS * DAY, id);
      }
      return {sessionId: id, account: account(row)};
    },

    listSessions: userId => all('SELECT id, created_at, last_seen_at, user_agent FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC', userId)
      .map(r => ({id: r.id, createdAt: r.created_at, lastSeenAt: r.last_seen_at, userAgent: r.user_agent || ''})),
    deleteSession: id => run('DELETE FROM sessions WHERE id = ?', id).changes > 0,
    deleteUserSession: (userId, id) => run('DELETE FROM sessions WHERE id = ? AND user_id = ?', id, userId).changes > 0,
    deleteOtherSessions: (userId, keepId) => run('DELETE FROM sessions WHERE user_id = ? AND id != ?', userId, keepId).changes,
    deleteExpiredSessions: (now = Date.now()) => run('DELETE FROM sessions WHERE expires_at <= ?', now).changes,

    // ── 기기 토큰 (훈비스·시리 단축어처럼 쿠키 없이 부르는 곳) ──
    // 원문은 만들 때 한 번만 돌려주고, DB에는 해시와 구분용 앞자리만 둡니다. scopes: 할 수 있는 일 목록 (예: ['hunbis'])
    createDeviceToken(userId, {name, scopes = []}, now = Date.now()) {
      const token = `haru_${randomBytes(32).toString('base64url')}`;
      const id = newId();
      run('INSERT INTO device_tokens (id, user_id, name, prefix, token_hash, scopes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, userId, String(name).slice(0, 40), token.slice(0, 10), hashToken(token), JSON.stringify(scopes), now);
      return {id, token};
    },

    // 원문으로 토큰과 계정을 찾습니다. 끊긴 토큰·정지 계정이면 null. 마지막 사용은 10분에 한 번 기록.
    findDeviceToken(token, now = Date.now()) {
      if (typeof token !== 'string' || !token.startsWith('haru_') || token.length > 100) return null;
      const row = one(`SELECT t.id AS token_id, t.scopes, t.revoked_at, t.last_used_at AS token_used, u.*
        FROM device_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?`, hashToken(token));
      if (!row || row.revoked_at !== null || row.status !== 'active') return null;
      if (!row.token_used || now - row.token_used > TOUCH_EVERY) run('UPDATE device_tokens SET last_used_at = ? WHERE id = ?', now, row.token_id);
      return {tokenId: row.token_id, scopes: JSON.parse(row.scopes), account: account(row)};
    },

    listDeviceTokens: userId => all(`SELECT id, name, prefix, scopes, created_at, last_used_at FROM device_tokens
      WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at`, userId)
      .map(r => ({id: r.id, name: r.name, prefix: r.prefix, scopes: JSON.parse(r.scopes), createdAt: r.created_at, lastUsedAt: r.last_used_at})),

    revokeDeviceToken: (userId, id, now = Date.now()) =>
      run('UPDATE device_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL', now, id, userId).changes > 0,
  };
}
