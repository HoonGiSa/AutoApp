-- 007: 위치 사건. 폰의 위치 앱(OwnTracks)이 하루 서버로 보낸 것에서 좌표는 버리고 '언제·무슨 일·어느 구역'만 남깁니다.

-- kind: enter(구역에 들어옴) | leave(나감) | move(큰 이동) | ping(살아 있음) | region | manual (코드에서 검사)
-- place: 폰 앱에 등록한 구역 이름(집·회사…). 좌표·주소는 저장하지 않습니다.
-- at: 폰이 잰 시각, received_at: 서버가 받은 시각 (둘의 차이 = 늦게 도착한 정도)
CREATE TABLE location_events (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  kind        TEXT NOT NULL,
  place       TEXT NOT NULL DEFAULT '',
  detail      TEXT NOT NULL DEFAULT '',
  at          INTEGER NOT NULL,
  received_at INTEGER NOT NULL
) STRICT;
CREATE INDEX location_events_user ON location_events(user_id, at);
