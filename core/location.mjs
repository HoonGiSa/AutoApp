import {createAccountStore} from './account-store.mjs';
import {canUse} from './auth/access.mjs';
import {ApiError} from './errors.mjs';
import {createLocationStore} from './location-store.mjs';
import {createSettingsStore} from './settings-store.mjs';

// 위치 사건 받기: 폰의 위치 앱(OwnTracks, 무료·오픈소스)이 스스로 하루 서버로 보냅니다.
// 왜 이 방식: 서버가 폰에 물어보는 방식(오픈클로 앱 location.get)은 아이폰이 앱을 재워서 못 받았음(2026-12-09 퇴근길 시험 3/9).
//   폰이 보내는 쪽은 서버가 폰을 깨울 필요가 없고, 못 닿으면 앱이 모아 뒀다 나중에 보냄. 아이폰·안드로이드 같은 형식.
//   앱은 '큰 이동만'(significant) 방식으로 씀: 5분에 500m쯤 움직였을 때와 등록한 구역(집·회사)을 드나들 때만 보냄 → 배터리를 거의 안 씀.
//
//   POST /api/location/owntracks      앱이 부르는 주소. 인증: HTTP Basic의 비밀번호 칸에 위치 전용 토큰(scopes ['location']), 아이디는 아무거나.
//        (Authorization: Bearer 토큰도 받음.) 쿠키 로그인은 받지 않음. 응답은 앱이 기대하는 빈 목록 [].
//        받는 것: _type transition(구역 enter·leave) · location(큰 이동·살아 있음). **좌표·고도·속도는 읽지 않고 버림** — 남기는 것은
//        사건 종류·구역 이름·시각·정확도(m)·연결 종류뿐. 그 밖의 종류와 빈 본문은 무시하고 [].
// 출발하면 길 안내 알림: 같은 값의 guide가 true일 때 (대중교통 모듈 modules/transit/commute.mjs가 만듦: 출발 때 첫 승차 지점 도착 정보 + 경로 요약,
//   환승 두 정거장 전 구역에 들어오면 다음에 탈 것의 도착 정보). 환승 구역은 sent 항목의 transfer {trip, ride, at}로 알아봄.
//   GET  /api/location/events         내 최근 사건 (설정 › 위치 화면에서 잘 오는지 확인)
//   POST /api/location/events/clear   내 사건 기록 지우기
//   GET  /api/location/tokens · POST /api/location/token {name} · POST /api/location/revoke {id}   위치 토큰 (원문은 만들 때 한 번만)
// 시리(siri)·위젯(widget)·하루 MCP(hunbis) 토큰과 서로 못 씀.
// 구역을 드나들 때 휴대폰 알림(시험용): 계정별 저장 값 LOCATION_KEY의 notify가 true일 때만 (설정 › 위치의 스위치).

export const LOCATION_SCOPE = 'location';
export const LOCATION_KEY = 'haru-location-v1';
const TOKENS_MAX = 5;
const FEATURE = 'transit'; // 출퇴근길 안내에 쓰는 것이라 대중교통 권한을 따름
const BODY_MAX = 64 * 1024;
const KIND_OF_TRIGGER = {p: 'ping', c: 'region', C: 'region', b: 'region', u: 'manual', r: 'manual'};

const hhmm = ms => new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(11, 16); // KST

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_MAX) throw new ApiError(413, '요청 데이터가 너무 큽니다.');
    chunks.push(Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString().trim();
  if (!raw) return null; // 앱이 가끔 빈 본문을 보냄 → 무시
  try { return JSON.parse(raw); } catch { throw new ApiError(400, 'JSON 형식이 올바르지 않습니다.'); }
}

// 앱이 보낸 것 → 남길 사건 (좌표는 여기서 버림). 남길 게 없으면 null
export function toLocationEvent(message, now = Date.now()) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
  const seconds = Number(message.tst);
  const at = Number.isFinite(seconds) && seconds > 0 ? Math.min(Math.round(seconds * 1000), now + 60_000) : now;
  const acc = Number(message.acc);
  const detail = JSON.stringify({
    ...(Number.isFinite(acc) && acc > 0 ? {acc: Math.round(acc)} : {}),
    ...(typeof message.conn === 'string' ? {conn: message.conn.slice(0, 1)} : {}),
  });
  const text = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 60) : '');
  if (message._type === 'transition') {
    if (message.event !== 'enter' && message.event !== 'leave') return null;
    return {kind: message.event, place: text(message.desc), detail, at};
  }
  if (message._type === 'location') {
    const regions = Array.isArray(message.inregions) ? message.inregions.map(text).filter(Boolean).slice(0, 5).join(', ') : '';
    return {kind: KIND_OF_TRIGGER[message.t] || 'move', place: regions, detail, at};
  }
  return null;
}

// notify(userId, {title, body, url, tag}): 휴대폰 알림 (core/push.mjs notifyUser).
// onEvent({account, event, prefs, recent, receivedAt}): 지금 넣어 둔 구역의 출발·도착이 새로 들어올 때 (출퇴근 길 안내, server.mjs가 대중교통 모듈에 이음).
//   폰 앱이 답을 기다리지 않게 뒤에서 돌림. prefs = 계정의 위치 설정({notify, guide, sent}), recent = 최근 사건(방금 것 포함)
export function createLocationRoutes({db, notify, onEvent = () => {}, now = Date.now, log = console}) {
  const accounts = createAccountStore(db);
  const store = createLocationStore(db);
  const settings = createSettingsStore(db);
  const locationTokens = userId => accounts.listDeviceTokens(userId).filter(t => t.scopes.includes(LOCATION_SCOPE));

  function who(req) {
    const header = String(req.headers.authorization || '');
    let token = '';
    if (header.startsWith('Bearer ')) token = header.slice(7).trim();
    else if (header.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString();
      token = decoded.slice(decoded.indexOf(':') + 1);
    }
    const found = token ? accounts.findDeviceToken(token) : null;
    if (!found || !found.scopes.includes(LOCATION_SCOPE)) throw new ApiError(401, '위치 토큰이 맞지 않아요. 하루 설정의 위치에서 토큰을 다시 만들어 주세요.');
    if (!canUse(found.account, FEATURE)) throw new ApiError(403, '이 계정은 대중교통을 쓸 수 없어요.');
    return found.account;
  }

  // 계정별 저장 값 {notify, sent: [{name, tst, rid}]}. sent = 화면이 폰 앱에 넣었다고 기억한 구역(이름·번호만)
  const prefsOf = userId => {
    try { return JSON.parse(settings.list(userId)[LOCATION_KEY] || 'null') || {}; } catch { return {}; }
  };
  // 지금 쓰는 구역인지: 하루에서 뺀 장소의 구역이 폰 앱에 남아 있을 수 있음(안드로이드는 링크로 못 지움) → 그런 구역의 사건은 기록만 하고 알림·후속 처리는 안 함.
  // 넣은 기록이 아예 없는 계정(손으로 구역을 만든 경우)은 모두 쓰는 구역으로 봄
  const isCurrentPlace = (prefs, place) => !Array.isArray(prefs.sent) || prefs.sent.some(item => item?.name === place);

  async function receive({req}) {
    const account = who(req);
    const event = toLocationEvent(await readBody(req), now());
    if (!event) return [];
    const received = now();
    if (!store.add({userId: account.id, ...event, now: received})) return [];
    log.log(`위치 사건: ${event.kind} (${Math.max(0, Math.round((received - event.at) / 1000))}초 뒤 도착)`); // 구역 이름·좌표는 안 남김
    const transition = event.kind === 'enter' || event.kind === 'leave';
    const prefs = transition ? prefsOf(account.id) : {};
    if (transition && !isCurrentPlace(prefs, event.place)) return [];
    // 시험용 알림: 환승 구역(길 안내용으로 넣은 정류장 구역)은 빼고 집·회사 같은 장소만
    const transferPlace = transition && Array.isArray(prefs.sent) && prefs.sent.some(item => item?.name === event.place && item.transfer);
    if (transition && notify && prefs.notify === true && !transferPlace) {
      const late = Math.round((received - event.at) / 1000);
      Promise.resolve(notify(account.id, {
        title: `위치 · ${event.place || '구역'} ${event.kind === 'enter' ? '도착' : '출발'}`,
        body: `${hhmm(event.at)}${late > 60 ? ` (서버에는 ${Math.round(late / 60)}분 뒤 도착)` : ''}`,
        url: '/settings/location/',
        tag: 'haru-location',
      })).catch(() => {});
    }
    if (transition) {
      Promise.resolve().then(() => onEvent({account, event, prefs, recent: store.recent(account.id), receivedAt: received}))
        .catch(error => log.error(`위치 사건 처리 실패: ${error.message}`));
    }
    return [];
  }

  const routes = [
    {method: 'POST', path: '/api/location/owntracks', access: 'public', rawBody: true, handle: receive},

    {method: 'GET', path: '/api/location/events', access: 'user', handle: ({account}) => ({events: store.recent(account.id)})},
    {method: 'POST', path: '/api/location/events/clear', access: 'user', handle: ({account}) => ({removed: store.clear(account.id)})},

    {method: 'GET', path: '/api/location/tokens', access: 'user', handle: ({account}) => ({
      tokens: locationTokens(account.id).map(({id, name, prefix, createdAt, lastUsedAt}) => ({id, name, prefix, createdAt, lastUsedAt})),
    })},
    {method: 'POST', path: '/api/location/token', access: 'user', handle: ({account, body}) => {
      if (!canUse(account, FEATURE)) throw new ApiError(403, '이 계정은 대중교통을 쓸 수 없어요.');
      if (locationTokens(account.id).length >= TOKENS_MAX) throw new ApiError(400, `위치 토큰은 ${TOKENS_MAX}개까지예요. 안 쓰는 토큰을 먼저 끊어 주세요.`);
      const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 40) : '내 폰';
      const {id, token} = accounts.createDeviceToken(account.id, {name, scopes: [LOCATION_SCOPE]}, now());
      accounts.audit({userId: account.id, action: 'location.token.create', detail: {id}});
      return {id, name, token};
    }},
    {method: 'POST', path: '/api/location/revoke', access: 'user', handle: ({account, body}) => {
      const mine = locationTokens(account.id).some(t => t.id === body?.id);
      if (!mine || !accounts.revokeDeviceToken(account.id, body.id, now())) throw new ApiError(404, '토큰을 찾지 못했어요.');
      accounts.audit({userId: account.id, action: 'location.token.revoke', detail: {id: body.id}});
      return {ok: true};
    }},
  ];

  return {routes: routes.map(route => ({...route, core: true})), store};
}
