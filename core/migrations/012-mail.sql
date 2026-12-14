-- 012: 메일 연결(IMAP). 계정마다 지메일·네이버 메일을 앱 비밀번호로 연결해 하루가 찾기·읽기·정리(휴지통)·보내기를 합니다.

-- mail_accounts: 연결한 메일함 하나
-- provider: gmail·naver (코드에서 검사 — core/mail/imap.mjs PROVIDERS)
-- address: 메일 주소(소문자)
-- secret: 앱 비밀번호를 암호화한 글(AES-256-GCM, 열쇠는 DB 밖 data/mail-key.json — core/mail/secret.mjs). 원문은 저장하지 않음
-- checked_at: 마지막으로 로그인에 성공한 때
CREATE TABLE mail_accounts (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  provider   TEXT NOT NULL,
  address    TEXT NOT NULL,
  secret     TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  checked_at INTEGER
) STRICT;
CREATE UNIQUE INDEX mail_accounts_address ON mail_accounts(user_id, address);
