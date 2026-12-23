-- 미니앱 같이 쓰기 (core/hunbis/mini-share.mjs): 만든 사람은 mini_apps.user_id, 초대받은·함께 쓰는 사람은 여기

-- copy_ok: 나가는 사람이 그때까지의 내용이 담긴 사본을 가져가도 되는지 (만든 사람이 정함)
ALTER TABLE mini_apps ADD COLUMN copy_ok INTEGER NOT NULL DEFAULT 0;

-- status: 'invited'(초대받음, 아직 안 보임) · 'joined'(함께 씀)
CREATE TABLE mini_members (
  app_id TEXT NOT NULL REFERENCES mini_apps(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  joined_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (app_id, user_id)
) STRICT;
CREATE INDEX mini_members_user ON mini_members(user_id, status);
