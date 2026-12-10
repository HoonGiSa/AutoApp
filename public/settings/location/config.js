// 설정 › 위치: 위치 앱(OwnTracks)에 넣을 설정 만들기. 화면 없이도 돌아가는 계산만 둡니다(테스트가 그대로 불러 씀).
// 앱은 owntracks:///config?inline=<base64 JSON> 링크를 열면 설정을 통째로 받습니다(아이폰·안드로이드 같음, owntracks.org booklet).

export const REGION_RADIUS = 150; // 구역 반지름(m). 너무 작으면 드나드는 것을 놓치고, 크면 일찍 알림
export const REGIONS_MAX = 10; // 아이폰은 앱 하나가 구역을 20개까지 지켜봄

// 저장한 길의 출발·경유·도착지 → 구역 후보 (같은 곳은 한 번만). x = 경도, y = 위도
export function placesFromTrips(trips) {
  const seen = new Set();
  const places = [];
  for (const trip of Array.isArray(trips) ? trips : []) {
    for (const place of [trip?.origin, trip?.destination, trip?.via]) {
      const lat = Number(place?.y);
      const lon = Number(place?.x);
      const name = typeof place?.name === 'string' ? place.name.trim().slice(0, 40) : '';
      if (!name || !Number.isFinite(lat) || !Number.isFinite(lon) || place.x === '' || place.y === '') continue;
      const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
      if (seen.has(key) || places.some(p => p.name === name)) continue;
      seen.add(key);
      places.push({name, lat, lon});
    }
  }
  return places.slice(0, REGIONS_MAX);
}

// 앱 설정: HTTP 방식(mode 3), 받는 주소, 토큰(비밀번호 칸), '큰 이동만'(monitoring 1), 구역들
export function buildConfig({origin, token, places = [], now = Date.now()}) {
  const tst = Math.floor(now / 1000);
  return {
    _type: 'configuration',
    mode: 3,
    url: `${origin}/api/location/owntracks`,
    auth: true,
    username: 'haru',
    password: token,
    deviceId: 'phone',
    tid: 'ha',
    monitoring: 1,
    waypoints: places.map((place, index) => ({
      _type: 'waypoint', desc: place.name, lat: place.lat, lon: place.lon, rad: REGION_RADIUS, tst: tst + index,
    })),
  };
}

// 한글이 든 JSON → base64 (UTF-8)
export function toBase64(text) {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// base64의 + / = 는 주소에서 뜻이 달라질 수 있어(안드로이드는 +를 빈칸으로 읽음) 퍼센트로 바꿔 넣음
export const configLink = config => `owntracks:///config?inline=${encodeURIComponent(toBase64(JSON.stringify(config)))}`;

const KIND_TEXT = {enter: '도착', leave: '출발', move: '이동', ping: '확인 신호', region: '구역 안', manual: '직접 보냄'};
const pad = n => String(n).padStart(2, '0');

// 사건 한 줄: {title, detail}. 시각은 폰이 잰 때, 서버에 늦게 닿았으면 얼마나 늦었는지도
export function eventText(event) {
  const when = new Date(event.at);
  const late = Math.round((event.receivedAt - event.at) / 1000);
  let info = {};
  try { info = JSON.parse(event.detail || '{}') || {}; } catch { /* 깨진 값은 무시 */ }
  const parts = [`${when.getMonth() + 1}/${when.getDate()} ${pad(when.getHours())}:${pad(when.getMinutes())}`];
  if (late >= 60) parts.push(`${Math.round(late / 60)}분 늦게 도착`);
  else if (late >= 10) parts.push(`${late}초 늦게 도착`);
  if (info.acc) parts.push(`정확도 ${info.acc}m`);
  if (info.conn) parts.push({w: '와이파이', m: '모바일', o: '연결 없음'}[info.conn] || '');
  const kind = KIND_TEXT[event.kind] || event.kind;
  return {title: event.place ? `${event.place} ${kind}` : kind, detail: parts.filter(Boolean).join(' · ')};
}
