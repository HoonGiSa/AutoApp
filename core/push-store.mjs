import {newId} from './db.mjs';

// 백그라운드 알림(웹 푸시) 구독 SQL: push_subscriptions. 이 표의 SQL은 여기만.
// 구독은 기기(브라우저)마다 하나이고, 같은 endpoint로 다시 구독하면 그 계정 것으로 덮어씁니다(기기를 다른 계정이 쓰게 된 경우).

const toSubscription = row => ({id: row.id, userId: row.user_id, endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth, createdAt: row.created_at, lastSentAt: row.last_sent_at});

export function createPushStore(db) {
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);

  return {
    save({userId, endpoint, p256dh, auth, userAgent = '', now = Date.now()}) {
      run(`INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent`,
      newId(), userId, endpoint, p256dh, auth, String(userAgent).slice(0, 300), now);
    },
    listFor: userId => all('SELECT * FROM push_subscriptions WHERE user_id = ? ORDER BY created_at', userId).map(toSubscription),
    remove: (userId, endpoint) => run('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', userId, endpoint).changes > 0,
    // 브라우저 회사가 '없는 구독'(404·410)이라고 하면 지움 (앱을 지웠거나 알림을 끈 기기)
    removeEndpoint: endpoint => run('DELETE FROM push_subscriptions WHERE endpoint = ?', endpoint).changes > 0,
    markSent: (id, now = Date.now()) => run('UPDATE push_subscriptions SET last_sent_at = ? WHERE id = ?', now, id),
    removeUser: userId => run('DELETE FROM push_subscriptions WHERE user_id = ?', userId),
  };
}
