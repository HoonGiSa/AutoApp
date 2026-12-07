-- 006: 캘린더 (modules/calendar). 캘린더 여러 개, 하루 계정끼리 공유, 일정(종일·반복·장소·메모·색), 사람별 알림.

-- 캘린더. 누가 어떤 권한으로 보는지는 calendar_members에 (만든 사람도 멤버 한 줄).
CREATE TABLE calendars (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- 캘린더를 보는 사람. 색·숨김·알림·기본 캘린더는 사람마다 따로(같은 가족 캘린더가 나는 하늘색, 엄마는 노랑).
-- role: owner(관리자) | editor(편집) | viewer(보기만), status: active | invited(초대 보냄·수락 전) — 코드에서 검사
CREATE TABLE calendar_members (
  calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id),
  role        TEXT NOT NULL,
  status      TEXT NOT NULL,
  color       TEXT NOT NULL,
  hidden      INTEGER NOT NULL DEFAULT 0,  -- 1이면 달력에 안 보임 (목록에서 체크 끔)
  notify      INTEGER NOT NULL DEFAULT 1,  -- 다른 사람이 일정을 바꾸면 알림
  is_default  INTEGER NOT NULL DEFAULT 0,  -- 새 일정·하루가 넣는 일정의 기본 캘린더 (사람마다 하나)
  invited_by  TEXT REFERENCES users(id),
  joined_at   INTEGER NOT NULL,
  PRIMARY KEY (calendar_id, user_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX calendar_members_user ON calendar_members(user_id);

-- 일정. 시간은 UTC 밀리초, [start_at, end_at). 종일 일정은 첫날 한국 0시 ~ 끝날 다음 날 한국 0시.
-- repeat: 반복 규칙 JSON {freq: daily|weekly|monthly|yearly|lunar, interval, days?, until?} (없으면 NULL)
-- last_end_at: 마지막 회차가 끝나는 시각 (조회 범위 거르기용, 끝없이 반복하면 NULL)
-- exdates: 반복 중 빠진 회차의 시작 시각 목록 JSON (이 일정만 지우기·고치기)
-- color: 일정 색 (NULL이면 보는 사람의 캘린더 색, 정하면 모두에게 같은 색)
CREATE TABLE calendar_events (
  id          TEXT PRIMARY KEY,
  calendar_id TEXT NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  all_day     INTEGER NOT NULL DEFAULT 0,
  start_at    INTEGER NOT NULL,
  end_at      INTEGER NOT NULL,
  repeat      TEXT,
  last_end_at INTEGER,
  exdates     TEXT NOT NULL DEFAULT '[]',
  color       TEXT,
  place       TEXT NOT NULL DEFAULT '',
  memo        TEXT NOT NULL DEFAULT '',
  created_by  TEXT REFERENCES users(id),
  updated_by  TEXT REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
) STRICT;
CREATE INDEX calendar_events_calendar ON calendar_events(calendar_id, start_at);

-- 일정 알림 (사람마다 따로). minutes: 시작 몇 분 전 (종일 일정은 첫날 0시 기준, -540 = 당일 오전 9시)
-- last_sent_for: 마지막으로 알린 회차의 시작 시각 (서버를 다시 켜도 두 번 보내지 않게)
CREATE TABLE calendar_reminders (
  event_id      TEXT NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users(id),
  minutes       INTEGER NOT NULL,
  last_sent_for INTEGER,
  PRIMARY KEY (event_id, user_id, minutes)
) STRICT, WITHOUT ROWID;
CREATE INDEX calendar_reminders_user ON calendar_reminders(user_id);
