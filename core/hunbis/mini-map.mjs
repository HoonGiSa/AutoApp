import {randomBytes} from 'node:crypto';
import {ApiError} from '../errors.mjs';

// 미니앱의 지도 (haru.map, 2026-12-25): 카카오맵을 하루 화면이 앱의 칸 자리에 대신 얹음 (유튜브와 같은 방식, public/hunbis/mini/host.js).
// 카카오 지도는 카카오의 스크립트를 불러와 돌려야 함 → 하루 화면과 같은 주소에서 돌리면 로그인한 하루의 모든 기능에 닿음. 그래서 세 겹으로 가둠:
//   ① 다른 주소에서: 하루의 두 번째 주소(ALLOWED_HOSTS에서 이름은 같고 포트가 다른 것, 예 :8443)에 지도만 있는 화면을 띄움 → 하루 화면의 문서에 못 닿음.
//      그 화면은 자기와 같은 주소에는 얹히지 않음(frame-ancestors에 자기 주소가 없음).
//   ② 그 화면의 보안 정책: 카카오의 스크립트·그림만, 연결(fetch)·양식·안쪽 틀은 모두 막음 → 하루 API를 부를 수 없음.
//   ③ sandbox: 새 창·바깥 이동 막음.
//   남은 것: 두 번째 주소로도 하루를 쓰면 그 주소의 기기 저장소(localStorage)는 카카오 스크립트가 읽을 수 있음(내보낼 길은 카카오 그림 주소뿐).
// 지도 화면이 받는 것은 핀(이름·자리)뿐. JavaScript 키는 원래 웹페이지에 드러나는 키이고 카카오 콘솔에 등록한 하루 주소에서만 됨(KAKAO_JS_KEY).
const split = host => { const at = host.lastIndexOf(':'); return at > 0 && !host.endsWith(']') ? [host.slice(0, at), host.slice(at + 1)] : [host, '']; };
const ofHosts = env => (env.ALLOWED_HOSTS || '').split(',').map(host => host.trim()).filter(Boolean);
const schemeOf = name => (name.endsWith('.ts.net') ? 'https' : 'http');
// 하루를 연 주소(host) → 지도를 띄울 다른 주소. 없으면 null (그때는 지도 대신 안내)
export function mapOrigin(host, env = process.env) {
  if (!env.KAKAO_JS_KEY) return null;
  const [name, port] = split(String(host || ''));
  const other = ofHosts(env).map(split).find(([n, p]) => n === name && p !== port);
  return other ? `${schemeOf(name)}://${name}${other[1] ? `:${other[1]}` : ''}` : null;
}
// 이 지도 화면을 얹어도 되는 하루 주소들 (자기 자신은 뺌)
export function mapParents(host, env = process.env) {
  const [name, port] = split(String(host || ''));
  return ofHosts(env).map(split).filter(([n, p]) => n === name && p !== port).map(([n, p]) => `${schemeOf(n)}://${n}${p ? `:${p}` : ''}`);
}

export const mapPolicy = (nonce, parents) => `default-src 'none'; script-src 'nonce-${nonce}' https://dapi.kakao.com https://t1.kakaocdn.net; style-src 'unsafe-inline'; img-src data: https://*.kakaocdn.net https://*.daumcdn.net; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${parents.join(' ') || "'none'"}; sandbox allow-scripts allow-same-origin`;

// 지도 화면 안에서 도는 코드 (소스가 글로 들어감 — 바깥 값을 쓰지 말 것). parents: 말을 주고받을 하루 주소들
function mapScript(parents) {
  const box = document.getElementById('map');
  const say = message => { for (const to of parents) parent.postMessage({haruMap: 1, ...message}, to); };
  const fail = text => { box.textContent = text; box.className = 'off'; };
  const near = value => Number.isFinite(value?.lat) && Number.isFinite(value?.lng) && Math.abs(value.lat) <= 90 && Math.abs(value.lng) <= 180;
  let map = null;
  let drawn = [];
  let line = null;
  let shown = ''; // 핀 자리가 그대로면 보던 자리를 움직이지 않음
  function draw({pins = [], center, zoom, path, me, tap} = {}) {
    const at = one => new kakao.maps.LatLng(one.lat, one.lng);
    const list = (Array.isArray(pins) ? pins : []).filter(near).slice(0, 300);
    map ||= new kakao.maps.Map(box, {center: at(near(center) ? center : list[0] || (near(me) && me) || {lat: 37.5665, lng: 126.978}), level: 5});
    if (!map.haru) {
      map.haru = true;
      map.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.RIGHT);
      kakao.maps.event.addListener(map, 'click', event => { if (map.tap) say({tap: {lat: event.latLng.getLat(), lng: event.latLng.getLng()}}); });
    }
    map.tap = tap === true;
    for (const one of drawn) one.setMap(null);
    drawn = list.map((pin, i) => {
      const mark = document.createElement('button');
      mark.type = 'button';
      mark.className = `pin${pin.on ? ' on' : ''}`;
      if (/^#[0-9a-f]{6}$/i.test(pin.color || '')) mark.style.setProperty('--pin', pin.color);
      const icon = document.createElement('b');
      icon.textContent = String(pin.icon ?? '📍').slice(0, 8);
      mark.append(icon);
      if (pin.name) { const name = document.createElement('span'); name.textContent = String(pin.name).slice(0, 30); mark.append(name); }
      mark.addEventListener('click', event => { event.stopPropagation(); say({pin: String(pin.id ?? i)}); });
      return new kakao.maps.CustomOverlay({map, position: at(pin), content: mark, yAnchor: 1.15, zIndex: pin.on ? 9 : 1, clickable: true});
    });
    if (near(me)) { const dot = document.createElement('i'); dot.className = 'me'; dot.title = '내 위치'; drawn.push(new kakao.maps.CustomOverlay({map, position: at(me), content: dot, yAnchor: .5, zIndex: 2})); }
    line?.setMap(null);
    const way = path === true ? list : Array.isArray(path) ? path.filter(near).slice(0, 2000) : [];
    line = way.length > 1 ? new kakao.maps.Polyline({map, path: way.map(at), strokeWeight: 4, strokeColor: '#3a6fd8', strokeOpacity: .85}) : null;
    const now = JSON.stringify([list.map(one => [one.lat, one.lng]), center, zoom, near(me) && [me.lat.toFixed(3), me.lng.toFixed(3)]]); // 내 위치는 100m쯤 움직였을 때만 다시 맞춤
    if (now === shown) return;
    shown = now;
    const all = near(me) ? [...list, me] : list; // 핀과 내 위치가 함께 보이게
    const level = Math.min(Math.max(Math.round(Number(zoom) || 5), 1), 14);
    if (near(center)) { map.setLevel(level); map.setCenter(at(center)); }
    else if (all.length > 1) { const bounds = new kakao.maps.LatLngBounds(); for (const one of all) bounds.extend(at(one)); map.setBounds(bounds, 60, 50, 30, 50); }
    else if (all.length) { map.setLevel(Number(zoom) ? level : 4); map.setCenter(at(all[0])); }
  }
  if (!window.kakao?.maps) { fail('지도를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.'); return; }
  kakao.maps.load(() => {
    addEventListener('message', event => { if (event.source === parent && parents.includes(event.origin) && event.data?.haruMap === 1) draw(event.data.set); });
    addEventListener('resize', () => map?.relayout());
    say({ready: true});
  });
}

const STYLE = `html,body,#map{margin:0;width:100%;height:100%;overflow:hidden}#map.off{display:grid;place-items:center;padding:20px;box-sizing:border-box;font:14px sans-serif;color:#666;background:#eee;text-align:center}
.pin{--pin:#ffffff;display:flex;align-items:center;gap:5px;max-width:170px;padding:5px 10px 5px 7px;border:1.5px solid #fff;border-radius:18px;background:var(--pin);color:#222;font:600 13px/1.2 -apple-system,'Noto Sans KR',sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer}
.me{display:block;width:16px;height:16px;border:3px solid #fff;border-radius:50%;background:#2f7bf6;box-shadow:0 0 0 6px rgba(47,123,246,.25),0 1px 4px rgba(0,0,0,.4)}
.pin b{font-size:16px;font-weight:400}.pin span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding:1px 0}.pin b:only-child{margin-right:-3px}.pin.on{border-color:#222;transform:scale(1.12)}`;

export function mapPage(host, env = process.env) {
  const nonce = randomBytes(16).toString('base64');
  const parents = mapParents(host, env);
  const key = encodeURIComponent(env.KAKAO_JS_KEY || '');
  return {
    headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'origin', 'Content-Security-Policy': mapPolicy(nonce, parents)},
    body: `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${STYLE}</style></head><body><div id="map"></div><script nonce="${nonce}" src="https://dapi.kakao.com/v2/maps/sdk.js?appkey=${key}&autoload=false"></script><script nonce="${nonce}">(${mapScript})(${JSON.stringify(parents).replace(/</g, '\\u003c')})</script></body></html>`,
  };
}

// 장소 찾기 (haru.places): 카카오 장소 검색 (서버의 REST 키). 같은 말은 한 시간 기억
const KEEP_MS = 60 * 60 * 1000;
export function createPlaceFinder({search, now = Date.now}) {
  const kept = new Map();
  return async function find({query, near} = {}) {
    const text = typeof query === 'string' ? query.trim().slice(0, 60) : '';
    if (text.length < 2) throw new ApiError(400, '찾을 곳을 두 글자 이상 적어 주세요.');
    const at = Number.isFinite(near?.lat) && Number.isFinite(near?.lng) ? {x: near.lng.toFixed(3), y: near.lat.toFixed(3)} : null;
    const key = JSON.stringify([text, at]);
    const t = now();
    for (const [old, one] of kept) if (one.until <= t) kept.delete(old);
    if (!kept.has(key)) {
      const found = (async () => {
        const places = await search({query: text, kind: 'keyword', size: 12, near: at});
        return places.length ? places : search({query: text, kind: 'address', size: 5});
      })();
      kept.set(key, {until: t + KEEP_MS, found});
      found.catch(() => kept.delete(key));
    }
    return (await kept.get(key).found).map(({name, address, x, y, phone, category, url}) => ({name, address, lat: Number(y), lng: Number(x), ...(phone ? {phone} : {}), ...(category ? {category} : {}), ...(url ? {url} : {})}))
      .filter(one => Number.isFinite(one.lat) && Number.isFinite(one.lng));
  };
}
