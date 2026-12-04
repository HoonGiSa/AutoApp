-- 002: 처음 로그인한 사람이 환영 화면(이름 확인·저장 정보 안내)을 마친 시각. 비어 있으면 환영 화면으로 보냅니다.
ALTER TABLE users ADD COLUMN welcomed_at INTEGER;
