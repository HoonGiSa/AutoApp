-- 미니앱 안에서 AI를 쓴 횟수 (사람마다 앱마다 하루에, core/hunbis/mini-ai.mjs). day: 한국 날짜
-- 앱을 지워도 그날 전체 횟수는 남아야 해서 앱 표에 묶지 않음. 지난 날의 줄은 지움
CREATE TABLE mini_ai_uses (
  user_id TEXT NOT NULL REFERENCES users(id),
  app_id TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (user_id, app_id, day)
) STRICT;
