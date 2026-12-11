-- 009: 예약(때 맞춰 알림). "20분 뒤에 빨래 꺼내라고 알려 줘", "매주 월요일 8시에 분리수거 알려 줘"

-- kind: notice(저장한 글을 그대로 알림) — 나중에 briefing(하루에게 물어 답을 알림)을 더함 (코드에서 검사)
-- next_at: 다음에 울릴 시각(UTC 밀리초). 한 번짜리가 울리고 나면 NULL(끝남)
-- repeat: 반복 규칙 JSON {freq: daily|weekly|monthly, clock: 분(한국 시각 0시부터), days?: [요일 0=일], day?: 날짜}, 한 번짜리는 NULL
CREATE TABLE schedules (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  kind         TEXT NOT NULL,
  text         TEXT NOT NULL,
  next_at      INTEGER,
  repeat       TEXT,
  enabled      INTEGER NOT NULL DEFAULT 1,
  last_sent_at INTEGER,
  created_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX schedules_user ON schedules(user_id, next_at);
CREATE INDEX schedules_due ON schedules(enabled, next_at);
