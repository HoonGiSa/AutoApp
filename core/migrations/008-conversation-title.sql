-- 대화 제목을 누가 지었는지: first = 첫 글 앞부분(하루가 아직 안 지음), ai = 하루가 대화를 보고 지음, user = 사람이 직접 바꿈.
-- 하루는 first인 제목만 바꿉니다. 지금까지의 대화는 user로 두어 건드리지 않습니다(사용자 결정 2026-12-10: 새로 만드는 대화부터).
ALTER TABLE chat_conversations ADD COLUMN title_by TEXT NOT NULL DEFAULT 'user';
