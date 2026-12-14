-- 013: 감시(정한 간격마다 하루가 뒤에서 확인하고, 알릴 일이 생겼을 때만 알림). 알림 예약(schedules)·브리핑(briefings)과 따로 둡니다.

-- watches: 감시 하나 = 무엇을 확인하고 어떤 때 알릴지(task) + 간격 + 끝나는 날
-- interval_min: 확인 간격(분). next_at: 다음 확인 때. until_at: 이때가 지나면 끝(지움). 모두 UTC 밀리초
-- keep: 1이면 알린 뒤에도 계속 확인, 0이면 한 번 알리고 꺼짐
-- state: 꺼진 까닭 ('' 켜져 있거나 사용자가 끔 · alerted 알리고 꺼짐 · login 로그인이 필요해 멈춤 · failed 계속 확인하지 못해 멈춤)
-- conversation_id: 걸어 둔 하루 대화(chat_conversations.id) — 알릴 일이 생기면 그 대화에 올림. 대화가 지워졌으면 새로 만듦
-- last_at·last_text: 마지막으로 확인한 때와 그 보고(다음 확인 때 '지난번'으로 넘김). fails: 잇따라 확인하지 못한 횟수
CREATE TABLE watches (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id),
  name            TEXT NOT NULL,
  task            TEXT NOT NULL,
  interval_min    INTEGER NOT NULL,
  next_at         INTEGER NOT NULL,
  until_at        INTEGER NOT NULL,
  keep            INTEGER NOT NULL DEFAULT 0,
  enabled         INTEGER NOT NULL DEFAULT 1,
  state           TEXT NOT NULL DEFAULT '',
  conversation_id TEXT,
  last_at         INTEGER,
  last_text       TEXT,
  alerted_at      INTEGER,
  fails           INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
) STRICT;
CREATE INDEX watches_user ON watches(user_id, created_at);
CREATE INDEX watches_due ON watches(enabled, next_at);
