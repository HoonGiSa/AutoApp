-- 004: 훈비스 대화를 여러 개로 (GPT처럼 왼쪽 대화 목록). 지금까지의 대화는 계정마다 대화 하나로 옮깁니다.

-- 대화. session = 오픈클로에 보내는 대화 이름(user 값, 소문자). 같은 이름이면 오픈클로가 같은 기억으로 이어 줍니다.
-- 옮긴 대화는 예전 이름 'haru-messenger' 그대로 → 훈비스가 지금까지의 대화를 계속 기억합니다.
CREATE TABLE chat_conversations (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  title      TEXT NOT NULL DEFAULT '',
  session    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX chat_conversations_user ON chat_conversations(user_id, updated_at);

ALTER TABLE chat_messages ADD COLUMN conversation_id TEXT REFERENCES chat_conversations(id);
CREATE INDEX chat_messages_conversation ON chat_messages(conversation_id, created_at);

-- 지금까지의 대화 → 계정마다 하나. 제목은 첫 질문 앞부분(없으면 '이전 대화').
INSERT INTO chat_conversations (id, user_id, title, session, created_at, updated_at)
SELECT 'm' || lower(hex(randomblob(11))), m.user_id,
  COALESCE((SELECT substr(trim(replace(replace(f.text, char(13), ' '), char(10), ' ')), 1, 30) FROM chat_messages f
            WHERE f.user_id = m.user_id AND f.role = 'user' AND trim(f.text) != '' ORDER BY f.created_at, f.rowid LIMIT 1), '이전 대화'),
  'haru-messenger', MIN(m.created_at), MAX(m.created_at)
FROM chat_messages m GROUP BY m.user_id;

UPDATE chat_messages SET conversation_id = (SELECT c.id FROM chat_conversations c WHERE c.user_id = chat_messages.user_id);
