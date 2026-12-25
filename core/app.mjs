import {readFile} from 'node:fs/promises';
import {extname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {canUse, check} from './auth/access.mjs';
import {mapOrigin} from './hunbis/mini-map.mjs';
import {ApiError} from './errors.mjs';
import {Reply} from './reply.mjs';

// 하루(AutoApp)의 공통 서버 기반입니다.
// - 기능 모듈(modules/)이 등록한 API를 /api/<모듈 id>/<경로>로 연결합니다.
// - public/ 폴더의 화면 파일을 제공합니다.
// - 접속 주소 확인, 요청 본문 검사, 오류 응답 형식을 한곳에서 처리합니다.
// - 로그인(auth, core/auth/routes.mjs)이 켜져 있으면 요청마다 로그인한 계정을 찾아 경로의 access 값으로 권한을 검사하고,
//   로그인 전인 사람이 화면을 열면 로그인 화면으로 보냅니다. 기능 모듈 API는 기본으로 'feature:<모듈 id>' 권한이 필요합니다.

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const BODY_LIMIT = 1024 * 1024;
const DEFAULT_PORT = 4317;

const CONTENT_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

const BASE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

// img-src blob: 메신저에서 보내기 전 사진 미리보기, media-src blob: 음성 대화의 하루 목소리(받은 소리 파일)
const PAGE_POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'";
// 화면 하나에만 더 허락하는 것. 미니앱: 하루 화면이 유튜브 재생기를 대신 얹음 (규칙은 core/hunbis/mini.mjs)
export const PAGE_EXTRA = {'/hunbis/mini/index.html': "; frame-src 'self' https://www.youtube-nocookie.com"};
// 미니앱 화면이 얹는 지도: 하루의 다른 주소에 띄움 (core/hunbis/mini-map.mjs)
const extraFor = (file, host, env) => (PAGE_EXTRA[file] ? PAGE_EXTRA[file] + [mapOrigin(host, env)].filter(Boolean).map(origin => ` ${origin}`).join('') : '');

// routes: 그 밖의 공통 경로 (하루 MCP 서버·메신저 등, {method, path, handle, access, core, rawBody, ownResponse})
//   bodyMax: JSON 본문 크기 제한 (기본 1MB)
//   rawBody: 본문을 JSON으로 읽지 않고 처리 함수가 req에서 직접 읽음 (파일 올리기)
//   ownResponse: 처리 함수가 res에 직접 응답을 씀 (파일 보내기, 답을 조금씩 흘려보내기)
// passthrough: 주소 앞부분(prefix)이 맞는 요청을 통째로 넘겨받는 곳 [{prefix, handle(req, res, {url, account}), upgrade?(req, socket, head, {url, account})}]
//   접속 주소 검사와 로그인 확인까지만 여기서 하고 권한은 받는 쪽이 봄 (사이트 로그인 화면 중계 — core/hunbis/browser-view.mjs)
export function createApp({modules, env = process.env, auth = null, routes: extraRoutes = [], passthrough = []}) {
  const routes = new Map();
  const knownPaths = new Set();
  const loginOn = Boolean(auth?.enabled);

  function register(method, path, handle, {access = 'public', core = false, rawBody = false, ownResponse = false, bodyMax = BODY_LIMIT} = {}) {
    routes.set(`${method} ${path}`, {handle, access, core, rawBody, ownResponse, bodyMax});
    knownPaths.add(path);
  }

  register('GET', '/api/status', async () => ({ok: true, modules: modules.map(m => m.id), login: loginOn}));
  // 로그인이 켜져 있으면 그 사람이 쓸 수 있는 기능만 보여줍니다.
  register('GET', '/api/modules', async ({account}) => ({
    modules: modules.filter(m => !loginOn || canUse(account, m.id)).map(({id, name, description, page, hue, icon, widgets = []}) => ({
      id,
      name,
      description,
      page,
      hue, // 기능 색 이름 (화면의 hue-* 색)
      icon, // 기능 아이콘: 24×24 SVG 안쪽 그림
      // 홈 화면에 올릴 수 있는 위젯 목록. 그리는 코드는 public/<id>/widgets.js에 있습니다.
      widgets: widgets.map(({type, name: widgetName, description: about}) => ({type, name: widgetName, description: about})),
    })),
  }), {access: 'user'});
  for (const module of modules) {
    for (const route of module.routes) {
      register(route.method, `/api/${module.id}/${route.path}`, route.handle, {access: route.access || `feature:${module.id}`});
    }
  }
  for (const route of [...(auth?.routes || []), ...extraRoutes]) register(route.method, route.path, route.handle, route);

  function findRoute(method, pathname) {
    const route = routes.get(`${method} ${pathname}`);
    if (route) return route;
    if (knownPaths.has(pathname)) throw new ApiError(405, '지원하지 않는 요청입니다.');
    throw new ApiError(404, '요청한 기능을 찾지 못했습니다.');
  }

  // 화면 없이 API만 호출합니다 (권한 검사 없이). 테스트와 진단 도구가 사용합니다.
  async function api(url, {method = 'GET', body} = {}) {
    return findRoute(method, url.pathname).handle({url, body, account: null});
  }

  // 권한 검사: 로그인이 꺼져 있으면 기능 API는 지금처럼 누구나, 로그인·계정·관리자 API는 '설정 필요'로 거절합니다.
  function allow(route, account) {
    if (loginOn) return check(route.access, account);
    if (route.core && route.access !== 'public') {
      throw new ApiError(503, `로그인 설정이 필요합니다: ${auth.missing.join(', ')}`);
    }
  }

  function isAllowedHost(host) {
    const port = Number(env.PORT || DEFAULT_PORT);
    const allowed = env.ALLOWED_HOSTS
      ? env.ALLOWED_HOSTS.split(',').map(h => h.trim()).filter(Boolean)
      : [`127.0.0.1:${port}`, `localhost:${port}`];
    return allowed.includes(host);
  }

  async function handler(req, res) {
    if (!isAllowedHost(req.headers.host)) {
      return sendJson(res, 403, {error: '허용된 접속 주소로 접속하세요.'});
    }
    const url = new URL(req.url, 'http://localhost');
    try {
      const who = auth ? auth.identify(req) : {account: null, sessionId: null};
      const pass = passthrough.find(item => url.pathname.startsWith(item.prefix));
      if (pass) return await pass.handle(req, res, {url, account: who.account});
      if (url.pathname.startsWith('/api/')) {
        const route = findRoute(req.method, url.pathname);
        allow(route, who.account);
        const body = req.method === 'POST' && !route.rawBody ? await readJsonBody(req, route.bodyMax) : undefined;
        const result = await route.handle({url, body, req, res, ...who});
        if (route.ownResponse) return;
        return result instanceof Reply ? sendReply(res, result) : sendJson(res, 200, result);
      }
      if (req.method !== 'GET') throw new ApiError(405, '지원하지 않는 요청입니다.');
      // 화면(HTML) 요청: 로그인 전이면 로그인 화면으로 (스크립트·스타일·그림 파일은 그대로 제공)
      const isPage = url.pathname.endsWith('/') || url.pathname.endsWith('.html') || !extname(url.pathname);
      const goTo = isPage && auth ? auth.gatePage(url, who) : null;
      if (goTo) return sendReply(res, new Reply({status: 302, location: goTo}));
      return await sendStatic(res, url.pathname, file => extraFor(file, req.headers.host, env));
    } catch (error) {
      if (res.headersSent) return res.end(); // 이미 응답을 쓰기 시작한 경우
      const message = error.status ? error.message : '처리 중 오류가 발생했습니다. 설정과 외부 서비스 상태를 확인하세요.';
      return sendJson(res, error.status || 500, {error: message});
    }
  }

  // 웹소켓 연결(server.on('upgrade')): passthrough 가운데 upgrade가 있는 곳만 받고 나머지는 끊음
  function upgrade(req, socket, head) {
    try {
      const url = new URL(req.url, 'http://localhost');
      const pass = isAllowedHost(req.headers.host) ? passthrough.find(item => item.upgrade && url.pathname.startsWith(item.prefix)) : null;
      if (!pass) return socket.destroy();
      const who = auth ? auth.identify(req) : {account: null};
      Promise.resolve(pass.upgrade(req, socket, head, {url, account: who.account})).catch(() => socket.destroy());
    } catch {
      socket.destroy();
    }
  }

  return {api, handler, upgrade};
}

function sendReply(res, reply) {
  const headers = {...BASE_HEADERS};
  if (reply.cookies.length) headers['Set-Cookie'] = reply.cookies;
  if (reply.location) {
    res.writeHead(reply.status, {...headers, Location: reply.location});
    return res.end();
  }
  res.writeHead(reply.status, {...headers, 'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(reply.body));
}

function sendJson(res, status, data) {
  res.writeHead(status, {...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}

async function readJsonBody(req, limit = BODY_LIMIT) {
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new ApiError(403, '같은 사이트에서 요청하세요.');
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) {
    throw new ApiError(415, 'JSON 요청이 필요합니다.');
  }
  const tooLarge = new ApiError(413, '요청 데이터가 너무 큽니다.');
  if (Number(req.headers['content-length']) > limit) throw tooLarge;

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += Buffer.byteLength(chunk);
    if (size > limit) throw tooLarge;
    chunks.push(Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString();
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'JSON 형식이 올바르지 않습니다.');
  }
}

async function sendStatic(res, pathname, extra = () => '') {
  const notFound = new ApiError(404, '페이지를 찾지 못했습니다.');
  let relative;
  try {
    relative = decodeURIComponent(pathname);
  } catch {
    throw notFound;
  }
  // 폴더 주소(/transit, /transit/)는 그 폴더의 index.html을 보여줍니다.
  if (relative.endsWith('/')) relative += 'index.html';
  else if (!extname(relative)) relative += '/index.html';

  // .env 같은 숨김 파일과 상위 폴더 접근을 막습니다.
  if (relative.split('/').some(part => part.startsWith('.'))) throw notFound;
  const file = resolve(PUBLIC_DIR, '.' + relative);
  if (!file.startsWith(PUBLIC_DIR.endsWith(sep) ? PUBLIC_DIR : PUBLIC_DIR + sep)) throw notFound;
  const type = CONTENT_TYPES[extname(file)];
  if (!type) throw notFound;

  let content;
  try {
    content = await readFile(file);
  } catch {
    throw notFound;
  }
  res.writeHead(200, {
    ...BASE_HEADERS,
    // 글자 파일에만 문자 인코딩을 붙입니다 (글꼴·그림 같은 이진 파일에는 붙이지 않음).
    'Content-Type': /^(text\/|application\/(json|manifest\+json)|image\/svg)/.test(type) ? `${type}; charset=utf-8` : type,
    'Content-Security-Policy': PAGE_POLICY + extra(relative),
    // 로고 글꼴은 바뀌지 않는 파일이라 기기에 30일 둠: 매번 새로 받으면 느린 폰에서 로고가 다른 글꼴로 먼저 보였다가 바뀜
    ...(type === 'font/woff2' ? {'Cache-Control': 'public, max-age=2592000'} : {}),
  });
  res.end(content);
}
