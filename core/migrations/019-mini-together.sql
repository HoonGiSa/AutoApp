-- 미니앱: 여럿이 함께 적는 내용의 이름들 (JSON 목록, 예 ["items"]). 이것이 바뀔 때만 같이 쓰는 사람에게 알림
-- 비면(NULL) 이 표시가 생기기 전에 만든 앱 → 코드가 짐작 (core/hunbis/mini-notify.mjs togetherOf)
ALTER TABLE mini_apps ADD COLUMN together TEXT;
ALTER TABLE mini_versions ADD COLUMN together TEXT;
