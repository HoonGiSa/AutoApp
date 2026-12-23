-- 미니앱 알림 (core/hunbis/mini-notify.mjs)
-- 앱이 맡긴 '정해 둔 때' 알림. user_id가 비면 함께 쓰는 모두에게, 있으면 그 사람에게만
-- spec: 앱이 넘긴 그대로(JSON, 같은 것을 다시 맡겼는지 견줌) · next_at: 다음에 울릴 때(없으면 아주 먼 때 — 내용이 바뀌면 다시 계산)
CREATE TABLE mini_alarms (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES mini_apps(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id),
  spec TEXT NOT NULL,
  next_at INTEGER NOT NULL
) STRICT;
CREATE INDEX mini_alarms_app ON mini_alarms(app_id, user_id);
CREATE INDEX mini_alarms_next ON mini_alarms(next_at);

-- 사람마다 앱마다 끈 알림 (줄이 없으면 둘 다 켜짐). changes: 같이 쓰는 사람이 내용을 바꿨을 때 · alarms: 앱이 정해 둔 때
CREATE TABLE mini_quiet (
  app_id TEXT NOT NULL REFERENCES mini_apps(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  changes INTEGER NOT NULL DEFAULT 0,
  alarms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (app_id, user_id)
) STRICT;
