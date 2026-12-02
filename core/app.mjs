import {readFile} from 'node:fs/promises';
import {extname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ApiError} from './errors.mjs';

// 하루(AutoApp)의 공통 서버 기반입니다.
// - 기능 모듈(modules/)이 등록한 API를 /api/<모듈 id>/<경로>로 연결합니다.
// - public/ 폴더의 화면 파일을 제공합니다.
// - 접속 주소 확인, 요청 본문 검사, 오류 응답 형식을 한곳에서 처리합니다.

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

// vercel.json의 Content-Security-Policy와 같은 값을 유지합니다.
const PAGE_POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.odsay.com; frame-ancestors 'none'";

export function createApp({modules, env = process.env}) {
  const routes = new Map();
  const knownPaths = new Set();

  function register(method, path, handle) {
    routes.set(`${method} ${path}`, handle);
    knownPaths.add(path);
  }

  register('GET', '/api/status', async () => ({ok: true, modules: modules.map(m => m.id)}));
  register('GET', '/api/modules', async () => ({
    modules: modules.map(({id, name, description, page, hue, icon, widgets = []}) => ({
      id,
      name,
      description,
      page,
      hue, // 기능 색 이름 (화면의 hue-* 색)
      icon, // 기능 아이콘: 24×24 SVG 안쪽 그림
      // 홈 화면에 올릴 수 있는 위젯 목록. 그리는 코드는 public/<id>/widgets.js에 있습니다.
      widgets: widgets.map(({type, name: widgetName, description: about}) => ({type, name: widgetName, description: about})),
    })),
  }));
  for (const module of modules) {
    for (const route of module.routes) {
      register(route.method, `/api/${module.id}/${route.path}`, route.handle);
    }
  }

  function findRoute(method, pathname) {
    const handle = routes.get(`${method} ${pathname}`);
    if (handle) return handle;
    if (knownPaths.has(pathname)) throw new ApiError(405, '지원하지 않는 요청입니다.');
    throw new ApiError(404, '요청한 기능을 찾지 못했습니다.');
  }

  // 화면 없이 API만 호출합니다. 테스트와 진단 도구, 나중에 훈비스 연동에서 사용합니다.
  async function api(url, {method = 'GET', body} = {}) {
    return findRoute(method, url.pathname)({url, body});
  }

  function isAllowedHost(host) {
    if (env.VERCEL) return true;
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
      if (url.pathname.startsWith('/api/')) {
        const handle = findRoute(req.method, url.pathname);
        const body = req.method === 'POST' ? await readJsonBody(req) : undefined;
        return sendJson(res, 200, await handle({url, body}));
      }
      if (req.method !== 'GET') throw new ApiError(405, '지원하지 않는 요청입니다.');
      return await sendStatic(res, url.pathname);
    } catch (error) {
      const message = error.status ? error.message : '처리 중 오류가 발생했습니다. 설정과 외부 서비스 상태를 확인하세요.';
      return sendJson(res, error.status || 500, {error: message});
    }
  }

  return {api, handler};
}

function sendJson(res, status, data) {
  res.writeHead(status, {...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') throw new ApiError(403, '같은 사이트에서 요청하세요.');
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) {
    throw new ApiError(415, 'JSON 요청이 필요합니다.');
  }
  const tooLarge = new ApiError(413, '요청 데이터가 너무 큽니다.');
  if (Number(req.headers['content-length']) > BODY_LIMIT) throw tooLarge;

  let raw;
  if (req.body !== undefined) {
    // Vercel은 본문을 미리 읽어 req.body에 넣어 줍니다.
    raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    if (Buffer.byteLength(raw) > BODY_LIMIT) throw tooLarge;
  } else {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += Buffer.byteLength(chunk);
      if (size > BODY_LIMIT) throw tooLarge;
      chunks.push(Buffer.from(chunk));
    }
    raw = Buffer.concat(chunks).toString();
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'JSON 형식이 올바르지 않습니다.');
  }
}

async function sendStatic(res, pathname) {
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
    'Content-Security-Policy': PAGE_POLICY,
  });
  res.end(content);
}
