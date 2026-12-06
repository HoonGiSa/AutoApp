-- 005: 백그라운드 알림(웹 푸시) 구독 + 대화가 어디서 시작됐는지(앱·시리)

-- 기기(브라우저)마다 하나. endpoint는 브라우저 회사(애플 등)의 푸시 주소, p256dh·auth는 알림 내용 암호화용 공개값.
CREATE TABLE push_subscriptions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  endpoint     TEXT NOT NULL UNIQUE,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  user_agent   TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,
  last_sent_at INTEGER
) STRICT;
CREATE INDEX push_subscriptions_user ON push_subscriptions(user_id);

-- source: app | siri (코드에서 검사). 시리로 이어 묻는 질문을 같은 대화에 모을 때 씁니다.
ALTER TABLE chat_conversations ADD COLUMN source TEXT NOT NULL DEFAULT 'app';
