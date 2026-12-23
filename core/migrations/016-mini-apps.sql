-- 미니앱: 하루에게 말로 만든 작은 앱 (core/hunbis/mini.mjs). 화면(html)과 앱이 저장한 내용(data)을 앱마다 하나씩.

-- html: 앱 화면(스타일·스크립트 포함) · guide: 내용(data)이 어떤 모양인지 만들 때 적어 둔 설명(하루가 내용을 읽고 쓸 때 봄)
-- data: 앱이 저장한 값(JSON) · rev: 내용이 바뀔 때마다 1씩 늘어남(열어 둔 화면이 바뀐 것을 알아봄)
CREATE TABLE mini_apps (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '',
  hue TEXT NOT NULL DEFAULT 'mint',
  guide TEXT NOT NULL DEFAULT '',
  html TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT 'null',
  rev INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX mini_apps_user ON mini_apps(user_id, updated_at);

-- 되돌리기: 바꾸기 직전의 화면과 내용을 함께. kind: 'edit'(앱을 고치기 전) · 'write'(하루가 내용을 쓰기 전) · 'restore'(되돌리기 전)
CREATE TABLE mini_versions (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES mini_apps(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  about TEXT NOT NULL,
  emoji TEXT NOT NULL,
  hue TEXT NOT NULL,
  guide TEXT NOT NULL,
  html TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX mini_versions_app ON mini_versions(app_id, created_at);
