// 설정 › 위치: 위치 앱(OwnTracks)에 넣을 설정 만들기. 화면 없이도 돌아가는 계산만 둡니다(테스트가 그대로 불러 씀).
// 앱은 owntracks:///config?inline=<base64 JSON> 링크를 열면 설정을 통째로 받습니다(아이폰·안드로이드 같음, owntracks.org booklet).

export const REGION_RADIUS = 150; // 구역 반지름(m). 너무 작으면 드나드는 것을 놓치고, 크면 일찍 알림
export const REGIONS_MAX = 10; // 아이폰은 앱 하나가 구역을 20개까지 지켜봄
export const TRANSFER_RADIUS = 250; // 환승하려고 내리는 정류장·역 구역(m). 타고 들어오고 지하에서는 위치가 덜 정확해 조금 넓게
export const TRANSFERS_MAX = 8;
const WALK = 3;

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

// 환승 안내용 구역: 지금 안내하는 경로(route)에서 갈아타려고 내리는 정류장·역. 그 구역에 들어오면(도착) 서버가 다음에 탈 것의 도착 정보를 알려 줌(modules/transit/commute.mjs).
//   → [{name: '퇴근 환승1', stop: '○○정류장', lat, lon, rad, salt, transfer: {trip: 길 id, ride: 다음에 탈 것의 차례(0부터), at: 다음 승차 지점 이름}}]
// 처음엔 한두 정거장 전에 알렸는데, 도착했을 때 받는 게 맞다는 사용자 결정으로 바꿈(2026-12-11). 내리는 곳 좌표가 없으면 다음에 타는 곳.
export function transferPlaces(trip, route) {
  const rides = (route?.segments || []).filter(segment => segment.type !== WALK);
  const places = [];
  for (let index = 0; index < rides.length - 1; index += 1) {
    const stations = Array.isArray(rides[index].stations) ? rides[index].stations : [];
    const hasPoint = station => station && station.x !== '' && station.y !== '' && Number.isFinite(Number(station.x)) && Number.isFinite(Number(station.y));
    const boarding = Array.isArray(rides[index + 1].stations) ? rides[index + 1].stations[0] : null;
    const stop = [stations.at(-1), boarding].find(hasPoint);
    const lat = Number(stop?.y);
    const lon = Number(stop?.x);
    if (!stop || !Number.isFinite(lat) || !Number.isFinite(lon) || stop.x === '' || stop.y === '') continue;
    places.push({
      name: `${trip.name} 환승${places.length + 1}`, stop: String(stop.stationName || ''), lat, lon, rad: TRANSFER_RADIUS, salt: `${trip.id}:${index + 1}`,
      transfer: {trip: trip.id, ride: index + 1, at: rides[index + 1].start},
    });
  }
  return places;
}

// 장소마다 늘 같은 번호(좌표로 계산). 앱은 구역을 tst·rid로 알아봐서, 같은 번호로 다시 넣으면 중복이 아니라 같은 구역으로 받음.
// 환승 구역은 다른 길의 구역과 같은 정류장일 수 있어 길·차례(salt)도 섞음
export function placeNumber(place) {
  let hash = 2166136261;
  for (const char of `${place.lat.toFixed(4)},${place.lon.toFixed(4)}${place.salt ? `#${place.salt}` : ''}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash;
}

const waypointsOf = places => places.map(place => {
  const number = placeNumber(place);
  return {_type: 'waypoint', desc: place.name, lat: place.lat, lon: place.lon, rad: place.rad || REGION_RADIUS, tst: 1_500_000_000 + (number % 100_000_000), rid: `haru${number.toString(16)}`};
});

// 앱에 넣은 구역 기억용 (좌표 없이 이름·번호만): 다음에 넣을 때 빠진 것을 알아내 지움
export const sentOf = places => waypointsOf(places).map(({desc, tst, rid}, index) => ({name: desc, tst, rid, ...(places[index].transfer ? {transfer: places[index].transfer} : {})}));

// 지난번에 넣었는데 이번엔 없는 구역
export function removedSince(sent, places) {
  const now = new Set(waypointsOf(places).map(w => w.rid));
  return (Array.isArray(sent) ? sent : []).filter(item => item && typeof item.rid === 'string' && /^haru[0-9a-f]+$/.test(item.rid)
    && Number.isFinite(item.tst) && typeof item.name === 'string' && !now.has(item.rid));
}

// 아이폰 앱은 같은 번호(rid)의 구역이 잘못된 좌표로 오면 그 구역을 지움(owntracks/ios Settings.m setWaypoints). 안드로이드는 확인 못 해서 안 보냄
const deletionsOf = removed => removed.map(item => ({_type: 'waypoint', desc: item.name, lat: 999, lon: 999, rad: 0, tst: item.tst, rid: item.rid}));

// 앱 설정: HTTP 방식(mode 3), 받는 주소, 토큰(비밀번호 칸), '큰 이동만'(monitoring 1), 구역들.
// 토큰이 없으면 구역만 담음(앱은 빠진 항목을 그대로 둠) → 길이 바뀌었을 때 토큰을 새로 안 만들고 구역만 다시 넣기
export function buildConfig({origin, token, places = [], removed = []}) {
  const waypoints = [...waypointsOf(places), ...deletionsOf(removed)];
  if (!token) return {_type: 'configuration', notificationEvents: false, waypoints};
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
    notificationEvents: false, // 구역을 드나들 때 앱이 직접 띄우는 알림 끔(안드로이드만 알아들음, 아이폰은 폰 설정 › 알림에서)
    waypoints,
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

const KIND_TEXT = {enter: '도착', leave: '출발', move: '위치 보냄', ping: '확인 신호', region: '구역 안', manual: '직접 보냄'};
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
