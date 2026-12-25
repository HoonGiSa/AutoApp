-- 미니앱이 하루 자료를 봐도 되는지 (사람마다 앱마다, core/hunbis/mini-sources.mjs). 줄이 없으면 아직 안 물음
-- what: 'calendar' 내 일정 · 'transit' 저장한 길 · 'share' 그 자료를 같이 쓰는 앱에 적어도 됨
CREATE TABLE mini_grants (
  app_id TEXT NOT NULL REFERENCES mini_apps(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  what TEXT NOT NULL,
  allowed INTEGER NOT NULL,
  PRIMARY KEY (app_id, user_id, what)
) STRICT;
