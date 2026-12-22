-- 뒤에서 올린 글 표시: 브리핑·모니터링처럼 대화의 오픈클로 세션이 아닌 따로 세션에서 만들어 올린 하루 글은 1.
-- 그 대화의 세션(하루의 대화 기억)은 이 글을 모르므로, 사용자가 다음 말을 할 때 서버가 함께 넘기고 0으로 바꿉니다.
ALTER TABLE chat_messages ADD COLUMN apart INTEGER NOT NULL DEFAULT 0;
