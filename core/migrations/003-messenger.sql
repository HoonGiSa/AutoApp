-- 003: 하루 메신저 (훈비스와 1:1 대화). 첨부 파일 자체는 디스크(data/uploads/<계정 표시>/<파일 id>)에 두고 여기엔 정보만 둡니다.

-- 대화 글. role: user | assistant, status: done | pending(훈비스가 답하는 중) | error (코드에서 검사)
CREATE TABLE chat_messages (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  role       TEXT NOT NULL,
  text       TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'done',
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX chat_messages_user_time ON chat_messages(user_id, created_at);

-- 첨부 파일: 먼저 올리고(message_id 비어 있음) 보낼 때 글에 붙입니다. 붙지 않은 채 하루 지난 파일은 지웁니다.
CREATE TABLE chat_files (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  message_id TEXT REFERENCES chat_messages(id),
  name       TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX chat_files_message ON chat_files(message_id);
CREATE INDEX chat_files_user ON chat_files(user_id, message_id);
