-- 014: 모니터링(예전 이름 '감시') 하나로 합침 — 웹사이트를 보는 것과 하루 앱 안의 내 자료를 보는 것(예전 '먼저 챙기기')을 같은 표에 둡니다.

-- look: 무엇을 보는지 ('web' 웹사이트 — 일꾼이 브라우저로 확인 · 'mine' 하루 앱 안의 사용자 자료 — 하루가 보는 도구만으로 확인)
-- soon: 1이면 다음 확인 때(next_at)를 기다리지 않고 곧 한 번 확인 (고치거나 다시 켰을 때 — next_at은 그대로 두어 '매일 8시' 같은 때가 밀리지 않게)
-- until_at이 0이면 끝나는 날 없음(끌 때까지)
ALTER TABLE watches ADD COLUMN look TEXT NOT NULL DEFAULT 'web';
ALTER TABLE watches ADD COLUMN soon INTEGER NOT NULL DEFAULT 0;
