-- 001: 계정·로그인·권한·기기용 토큰·사용자 설정·사용 기록
-- 시간 칸(*_at)은 모두 UTC 밀리초 정수. ID는 core/db.mjs newId()의 무작위 문자열.
-- 역할·상태·로그인 방법처럼 늘어날 수 있는 값은 CHECK로 묶지 않고 코드에서 검사합니다.

-- 계정. 지우지 않고 status로 정지합니다.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member',   -- admin | member
  status        TEXT NOT NULL DEFAULT 'active',   -- active | disabled
  created_at    INTEGER NOT NULL,
  last_login_at INTEGER
) STRICT;

-- 로그인 방법: 계정 하나에 여러 개(지금은 google, 나중에 apple·kakao·passkey).
-- subject는 제공자가 주는 변하지 않는 사용자 번호(구글의 sub). 이메일은 바뀔 수 있어 참고용으로만 둡니다.
CREATE TABLE login_methods (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  provider     TEXT NOT NULL,
  subject      TEXT NOT NULL,
  email        TEXT,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  UNIQUE (provider, subject)
) STRICT;
CREATE INDEX login_methods_user ON login_methods(user_id);

-- 가입 허용 목록: 관리자가 넣은 이메일만 처음 로그인할 수 있습니다.
CREATE TABLE invites (
  email            TEXT PRIMARY KEY COLLATE NOCASE,
  role             TEXT NOT NULL DEFAULT 'member',
  invited_by       TEXT REFERENCES users(id),
  created_at       INTEGER NOT NULL,
  accepted_user_id TEXT REFERENCES users(id),
  accepted_at      INTEGER
) STRICT;

-- 로그인 세션(기기별). id는 쿠키 값의 SHA-256 해시입니다 (원문은 저장하지 않음).
CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  user_agent   TEXT
) STRICT;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expires ON sessions(expires_at);

-- 기능 권한: 계정이 쓸 수 있는 기능 한 줄씩 (모듈 id 또는 'hunbis').
CREATE TABLE user_features (
  user_id    TEXT NOT NULL REFERENCES users(id),
  feature    TEXT NOT NULL,
  granted_by TEXT REFERENCES users(id),
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, feature)
) STRICT, WITHOUT ROWID;

-- 기기용 토큰(시리 단축어 등). token_hash는 SHA-256 해시, prefix는 관리자 화면에서 구분용 앞자리.
-- scopes는 할 수 있는 일 목록(JSON 배열, 예: ["hunbis"]). 끊으면 revoked_at을 채웁니다.
CREATE TABLE device_tokens (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  name         TEXT NOT NULL,
  prefix       TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  scopes       TEXT NOT NULL DEFAULT '[]',
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at   INTEGER
) STRICT;
CREATE INDEX device_tokens_user ON device_tokens(user_id);

-- 사용자 설정: 이름 → JSON 값 (테마·분위기·효과·홈 위젯 배치 등). 새 설정이 생겨도 표를 바꾸지 않습니다.
CREATE TABLE user_settings (
  user_id    TEXT NOT NULL REFERENCES users(id),
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
) STRICT, WITHOUT ROWID;

-- 사용 기록: 누가(via: web | hunbis | token | system) 언제 무엇을. 밖으로 드러나지 않아 순번 id를 씁니다.
CREATE TABLE audit_log (
  id      INTEGER PRIMARY KEY,
  at      INTEGER NOT NULL,
  user_id TEXT REFERENCES users(id),
  via     TEXT NOT NULL,
  action  TEXT NOT NULL,
  detail  TEXT
) STRICT;
CREATE INDEX audit_log_at ON audit_log(at);
CREATE INDEX audit_log_user ON audit_log(user_id, at);
