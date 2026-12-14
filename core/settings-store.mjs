// 계정별 저장 값(user_settings 표): 설정·홈 위젯 배치·저장한 길·날씨 지역 등을 '이름 → JSON 문자열'로 둡니다.
// 이 표의 SQL은 이 파일에만 둡니다 (AGENTS.md 데이터 규칙).

export function createSettingsStore(db) {
  return {
    // {이름: JSON 문자열}
    list(userId) {
      const rows = db.prepare('SELECT key, value FROM user_settings WHERE user_id = ? ORDER BY key').all(userId);
      return Object.fromEntries(rows.map(row => [row.key, row.value]));
    },
    set(userId, key, value, now = Date.now()) {
      db.prepare(`INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(userId, key, value, now);
    },
    // 그 이름의 값을 가진 모든 계정 [{userId, value}] (때 맞춰 도는 일이 켜 둔 계정을 찾을 때)
    listByKey(key) {
      return db.prepare('SELECT user_id, value FROM user_settings WHERE key = ? ORDER BY user_id').all(key).map(row => ({userId: row.user_id, value: row.value}));
    },
    remove(userId, key) {
      db.prepare('DELETE FROM user_settings WHERE user_id = ? AND key = ?').run(userId, key);
    },
    // 계정을 지울 때 그 계정의 저장 값 전부
    removeUser(userId) {
      db.prepare('DELETE FROM user_settings WHERE user_id = ?').run(userId);
    },
  };
}
