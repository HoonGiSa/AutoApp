-- 010: 브리핑(때가 되면 하루에게 물어 답을 알림으로). 알림 예약(schedules)과 따로 둡니다.

-- briefings: 브리핑 하나 = 울릴 때 + 담긴 부탁들. 반복(repeat)이 있으면 '시간대', 없으면 한 번짜리(울리면 지움)
-- name: 시간대 이름(예: 아침 브리핑)
-- next_at·repeat·enabled: schedules와 같은 뜻 (UTC 밀리초, 반복 규칙 JSON)
-- conversation_id: 그 시간대의 답이 쌓이는 하루 대화(chat_conversations.id). 처음 울릴 때 만들고, 사용자가 대화를 지웠으면 다음에 새로 만듦
CREATE TABLE briefings (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id),
  name            TEXT NOT NULL,
  next_at         INTEGER NOT NULL,
  repeat          TEXT,
  enabled         INTEGER NOT NULL DEFAULT 1,
  conversation_id TEXT,
  last_sent_at    INTEGER,
  created_at      INTEGER NOT NULL
) STRICT;
CREATE INDEX briefings_user ON briefings(user_id, next_at);
CREATE INDEX briefings_due ON briefings(enabled, next_at);

-- briefing_items: 브리핑에 담긴 부탁 (position 순서대로 한 번에 물음)
CREATE TABLE briefing_items (
  id          TEXT PRIMARY KEY,
  briefing_id TEXT NOT NULL REFERENCES briefings(id),
  text        TEXT NOT NULL,
  position    INTEGER NOT NULL
) STRICT;
CREATE INDEX briefing_items_of ON briefing_items(briefing_id, position);
