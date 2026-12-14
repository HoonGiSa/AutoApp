-- 대화 고정: 사용자가 대화 목록 맨 위에 고정한 시각(UTC 밀리초), 고정 안 했으면 NULL.
-- 하루 비서 대화(source 'assistant')는 이 값과 상관없이 언제나 맨 위에 고정됩니다.
ALTER TABLE chat_conversations ADD COLUMN pinned_at INTEGER;
