import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync} from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import {join} from 'node:path';
import {canUse, HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';
import {askHunbis, gatewaySettings} from './gateway.mjs';
import {workerIdFor} from './names.mjs';

// 사이트 로그인 화면 중계(2026-12-14): 일꾼마다 따로 있는 격리 브라우저(도커 컨테이너, 하루 동기화가 설정)의 화면을 그 계정에게만 보여 줘서,
// 사용자가 네이버 같은 사이트에 **직접** 로그인하게 합니다. 로그인해 두면 하루가 그 브라우저로 장바구니 담기·예약 알아보기를 대신 합니다(core/hunbis/work.mjs naverHint).
// 컨테이너의 화면 창(noVNC)은 미니서버 안(127.0.0.1)에서만 열리므로 하루 서버가 로그인한 계정을 확인한 뒤 그 계정 일꾼의 컨테이너로만 이어 줍니다.
//   POST /api/browser/open {site}   그 계정 일꾼의 브라우저를 켜고(일꾼에게 로그인 화면을 열게 함) 볼 주소와 화면 창 비밀번호를 돌려줌
//   GET  /browser-view/<파일>        화면 창의 파일 (noVNC)        ← createApp의 passthrough
//   WS   /browser-view/websockify   화면·키보드·마우스            ← createApp의 upgrade
// 사용자가 치는 글자(사이트 비밀번호 포함)는 이 서버를 지나가기만 하고 저장·기록하지 않습니다. 화면 창 비밀번호는 컨테이너마다 오픈클로가 만든 값으로,
// 로그인한 그 계정의 화면에만 주소 조각(#)으로 넘깁니다(서버 로그·주소 기록에 안 남는 자리).

export const VIEW_PREFIX = '/browser-view/';
export const SITES = {naver: {name: '네이버', url: 'https://nid.naver.com/nidlogin.login'}};
const NOVNC_PORT = '6080/tcp';
const PASSWORD_ENV = 'OPENCLAW_BROWSER_NOVNC_PASSWORD';
const DOCKER = process.env.HARU_DOCKER || join(process.env.ProgramFiles || 'C:\\Program Files', 'Docker', 'Docker', 'resources', 'bin', 'docker.exe');
const OPEN_TIMEOUT_MS = 120000;

// input: 표준 입력으로 넘길 글(사용자가 친 글 — 명령줄에 안 남게)
const runDocker = (args, {input} = {}) => new Promise((resolve, reject) => {
  const child = execFile(DOCKER, args, {encoding: 'utf8', windowsHide: true, timeout: 20000}, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  if (input !== undefined) child.stdin.end(input);
});

// 컨테이너가 그 일꾼의 것인지: 오픈클로가 붙인 꼬리표(openclaw.sessionKey = agent:<일꾼>:…)나 연결된 폴더(workspace-<일꾼>)로 봄. 이름에는 일꾼 id가 없음(해시).
export const BROWSER_PREFIX = 'openclaw-sbx-browser';
export function ownedBy(info, workerId) {
  const id = workerId.toLowerCase();
  const key = String(info?.Config?.Labels?.['openclaw.sessionKey'] || '').toLowerCase();
  if (key.split(':')[0] === 'agent' && key.split(':')[1] === id) return true;
  return (info?.Mounts || []).some(mount => String(mount.Source || '').toLowerCase().split(/[\\/]/).includes(`workspace-${id}`));
}

// 컨테이너 안에서 크로미움에게 직접 물음(일꾼·AI를 안 거침, 1초 안쪽): 열린 탭 주소 목록, 새 탭으로 주소 열기.
// 크로미움의 조종 포트는 컨테이너 안 127.0.0.1에만 열려 있음(오픈클로 시작 프로그램: 밖에 내는 포트 9222 + 1).
// show <주소>: 그 사이트의 탭이 없으면 새로 열고, **그 탭을 앞으로 가져옴** — 브라우저가 켜질 때 생기는 빈 탭(about:blank)이 로그인 탭을 가려
//   사용자에게 빈 화면만 보였음(2026-12-14 실제 시험). 탭은 닫지 않음: 빈 탭까지 닫았더니 남은 탭이 없어져 브라우저가 스스로 꺼졌음(같은 날).
//   주소 없이 show면 열려 있는 웹 화면 가운데 가장 최근에 보던 것을 앞으로(목록은 최근 것부터). 새 탭 주소는 통째로 바꿔 적어야 &·%가 그대로 감.
const TAB_SCRIPT = [
  'import sys, json, urllib.request, urllib.parse',
  "base = 'http://127.0.0.1:9223/json'",
  "def get(path, method='GET'): return urllib.request.urlopen(urllib.request.Request(base + path, method=method), timeout=5).read()",
  "def pages(): return [t for t in json.loads(get('/list')) if t.get('type') == 'page']",
  "def host(u): return urllib.parse.urlsplit(u).hostname or ''",
  "if sys.argv[1] == 'show':",
  "    want = sys.argv[2] if len(sys.argv) > 2 else ''",
  "    web = [t for t in pages() if t.get('url', '').startswith('http')]",
  "    if want and not [t for t in web if host(t['url']) == host(want)]:",
  "        get('/new?' + urllib.parse.quote(want, safe=''), 'PUT')",
  "        web = [t for t in pages() if t.get('url', '').startswith('http')]",
  "    front = ([t for t in web if host(t['url']) == host(want)] if want else web[:1])",
  "    if front: get('/activate/' + front[0]['id'])",
  "print(json.dumps([t.get('url', '') for t in pages()]))",
].join(String.fromCharCode(10));
// 열린 탭 주소 목록. show가 참이면 위처럼 앞으로 가져온 뒤의 목록 (url: 꼭 떠 있어야 할 주소)
export async function browserTabs(name, docker = runDocker, {show = false, url = ''} = {}) {
  try {
    const list = JSON.parse(await docker(['exec', name, 'python3', '-c', TAB_SCRIPT, show ? 'show' : 'list', ...(show && url ? [url] : [])]));
    return Array.isArray(list) ? list.map(String) : null;
  } catch {
    return null;
  }
}
// 사용자가 하루 앱의 입력칸에 적은 글·누른 단추를 브라우저에 대신 넣음(xdotool, 이미지 4부터). 폰에서는 화면 창 안에서 자판이 안 올라와서(2026-12-14 사용자 확인).
// 글은 표준 입력으로만 넘기고 어디에도 남기지 않음(아이디·비밀번호일 수 있음). 하루(GPT)·일꾼을 거치지 않음.
export const TYPE_MAX = 500;
export const VIEW_KEYS = {enter: 'Return', backspace: 'BackSpace', tab: 'Tab', bigger: 'ctrl+plus', smaller: 'ctrl+minus', normal: 'ctrl+0'};
export async function typeInBrowser(name, docker = runDocker, {text = '', key = ''} = {}) {
  const base = ['exec', '-i', '-e', 'DISPLAY=:1', name, 'xdotool'];
  if (key) await docker([...base, 'key', '--clearmodifiers', VIEW_KEYS[key]]);
  else await docker([...base, 'type', '--delay', '25', '--file', '-'], {input: text});
}
// 기억해 둘 수 있는 로그인 주소: https, 이름으로 된 바깥 사이트만 (집 안 주소·IP는 안 받음 — 브라우저도 따로 막음)
export function loginUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || !/^[a-z0-9.-]+[.][a-z]{2,}$/.test(host) || /(^|[.])(internal|local|lan|home|localdomain|ts[.]net)$/.test(host)) return '';
    return url.href.length <= 2000 ? url.href : '';
  } catch {
    return '';
  }
}
const hostOf = url => { try { return new URL(url).hostname; } catch { return ''; } };
const sameSite = (a, b) => { try { return new URL(a).hostname === new URL(b).hostname; } catch { return false; } };
const WALL_MS = 6 * 60 * 60 * 1000; // 기억한 로그인 주소를 쓰는 시간

// 그 일꾼의 켜져 있는 브라우저 컨테이너 찾기 → {port, password, name} | null
export async function findBrowser(workerId, docker = runDocker) {
  try {
    const names = (await docker(['ps', '--format', '{{.Names}}'])).split(/\r?\n/).map(name => name.trim()).filter(name => name.startsWith(BROWSER_PREFIX));
    if (!names.length) return null;
    const info = JSON.parse(await docker(['inspect', ...names])).find(one => ownedBy(one, workerId));
    const port = Number(info?.NetworkSettings?.Ports?.[NOVNC_PORT]?.find(bind => ['127.0.0.1', '0.0.0.0', ''].includes(bind.HostIp ?? ''))?.HostPort);
    const password = (info?.Config?.Env || []).map(line => line.split(/=(.*)/s)).find(([key]) => key === PASSWORD_ENV)?.[1] || '';
    return port > 0 && password ? {port, password, name: String(info.Name || '').replace(/^[/]/, '')} : null;
  } catch {
    return null;
  }
}

export function createBrowserView({env = process.env, docker = runDocker, fetchImpl = fetch, forgetSession = () => {}, available = () => env.HARU_WORKER_BROWSER !== '0' && existsSync(DOCKER),
  connect = net.connect, request = http.request, log = console.log, pause = ms => new Promise(resolve => { setTimeout(resolve, ms); })}) {
  const settings = gatewaySettings(env);
  const opening = new Set(); // 여는 중인 계정 (같은 계정이 두 번 누르지 않게)
  const allowed = account => Boolean(account && canUse(account, HUNBIS));
  // 일하다 만난 로그인 화면의 주소(작업이 끝날 때 work.mjs가 알려 줌, 서버 메모리): 브라우저가 그 사이 새로 켜져 화면이 사라졌어도 다시 열어 주려고
  const walls = new Map();
  function loginWall(userId, value) {
    const url = loginUrl(value);
    if (url) walls.set(userId, {url, at: Date.now()});
    return Boolean(url);
  }
  const wallOf = userId => { const wall = walls.get(userId); return wall && Date.now() - wall.at < WALL_MS ? wall.url : ''; };
  const NOTHING = '열려 있는 로그인 화면이 없어요. 하루에게 그 일을 다시 시켜 주세요.';

  // 브라우저 컨테이너가 꺼져 있으면 일꾼에게 빈 화면을 열게 해서 켬(오픈클로가 이때 만듦) → 로그인 주소는 그 뒤 서버가 직접 엶
  // (일꾼이 연 탭은 그 세션이 끝나면 닫힐 수 있고, 일꾼이 주소를 안 여는 일도 있었음)
  // site가 없으면(하루가 일하다 로그인 화면을 만났을 때) 브라우저가 지금 보고 있는 화면을 그대로 보여 줌 — 일꾼이 로그인 화면을 연 채 멈춰 있음
  async function open(account, {site} = {}) {
    const target = site ? SITES[site] : null;
    if (site && !target) throw new ApiError(400, '아직 준비되지 않은 사이트예요.');
    if (!available()) throw new ApiError(503, '이 서버에서는 사이트 로그인을 쓸 수 없어요(일꾼 전용 브라우저가 준비되지 않음).');
    const view = `${VIEW_PREFIX}vnc.html?autoconnect=1&resize=scale&reconnect=1&path=websockify`;
    const wall = target ? '' : wallOf(account.id);
    if (!target) {
      // 브라우저가 켜져 있으면 일꾼을 안 거치고 바로: 로그인 화면이 그대로 있으면 그대로, 사라졌으면(브라우저가 새로 켜짐) 기억한 주소를 다시 엶. 빈 화면은 보여 주지 않음
      const running = await findBrowser(workerIdFor(account.id), docker);
      if (running) {
        const tabs = await browserTabs(running.name, docker, {show: true, url: wall});
        const real = (tabs || []).filter(url => /^https?:/.test(url));
        if (wall ? real.some(url => sameSite(url, wall)) : real.length) return {site: '', name: '', host: hostOf(wall || real[0]), view, password: running.password};
        if (!wall && tabs) throw new ApiError(409, NOTHING);
      } else if (!wall) throw new ApiError(409, NOTHING);
    }
    if (opening.has(account.id)) throw new ApiError(409, '로그인 화면을 여는 중이에요. 잠시만 기다려 주세요.');
    opening.add(account.id);
    const workerId = workerIdFor(account.id);
    const session = `haru-view-${randomBytes(6).toString('hex')}`;
    try {
      await askHunbis({settings, agentId: workerId, session, fetchImpl, timeoutMs: OPEN_TIMEOUT_MS,
        content: [{type: 'input_text', text: `브라우저 도구로 about:blank 을 여세요(profile·target은 지정하지 않음). 그것만 하고 다른 일은 하지 마세요. 화면의 글을 읽거나 입력하지 말고 "열었어요"라고만 답하세요.`}]});
    } catch {
      // 일꾼이 답을 못 해도 브라우저는 떠 있을 수 있어 아래에서 다시 확인
    } finally {
      opening.delete(account.id);
      forgetSession(workerId, session);
    }
    const found = await findBrowser(workerId, docker);
    if (!found) throw new ApiError(502, '브라우저를 켜지 못했어요. 잠시 뒤에 다시 해 주세요. 계속 안 되면 미니서버의 도커가 켜져 있는지 확인이 필요해요.');
    // 일꾼이 브라우저만 켜고 주소를 안 여는 일이 있어(2026-12-14 실제 시험) 서버가 직접 확인하고 엶. 막 켜진 브라우저는 잠깐 답이 없을 수 있어 몇 번 다시 봄
    const want = target?.url || wall;
    if (want) {
      let shown = false;
      for (let attempt = 0; attempt < 5 && !shown; attempt++) {
        shown = Boolean((await browserTabs(found.name, docker, {show: true, url: want}))?.some(url => sameSite(url, want)));
        if (!shown) await pause(1000);
      }
      if (!shown) throw new ApiError(502, '로그인 화면을 열지 못했어요. 잠시 뒤에 다시 눌러 주세요.');
    }
    log('사이트 로그인 화면: 열림'); // 누구인지·어느 사이트인지는 안 남김
    // path는 화면 창이 지금 폴더(/browser-view/) 기준으로 붙임 → 'websockify'만 (앞 폴더까지 적으면 주소가 겹침, 2026-12-14 확인)
    return {site: site || '', name: target?.name || '', host: hostOf(want), view, password: found.password}; // host: 브라우저에 주소창이 없어서(이미지의 --kiosk) 시트 제목에 보여 줌
  }

  // 시트의 입력칸·단추 → 그 계정 브라우저에 글자·단추 넣기 {text} 또는 {key}
  async function type(account, {text, key} = {}) {
    const words = typeof text === 'string' ? text : '';
    if (key ? !Object.hasOwn(VIEW_KEYS, key) : !words || words.length > TYPE_MAX || /[\u0000-\u001f]/.test(words)) throw new ApiError(400, key ? '모르는 단추예요.' : `넣을 글을 ${TYPE_MAX}자 안으로 적어 주세요.`);
    const found = await findBrowser(workerIdFor(account.id), docker);
    if (!found) throw new ApiError(404, '브라우저가 꺼져 있어요. 닫고 다시 열어 주세요.');
    try {
      await typeInBrowser(found.name, docker, key ? {key} : {text: words});
    } catch {
      throw new ApiError(502, '브라우저에 넣지 못했어요. 다시 해 주세요.');
    }
    return {ok: true};
  }

  const refuse = (res, status, message) => { res.writeHead(status, {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'}); res.end(message); };

  // 화면 창의 파일 보내기 (GET만, 그 계정 일꾼의 컨테이너에서)
  async function handle(req, res, {url, account}) {
    if (!allowed(account)) return refuse(res, 401, '로그인이 필요해요.');
    if (req.method !== 'GET') return refuse(res, 405, '지원하지 않는 요청이에요.');
    const path = url.pathname.slice(VIEW_PREFIX.length);
    if (!/^[A-Za-z0-9_./-]*$/.test(path) || path.includes('..')) return refuse(res, 400, '잘못된 주소예요.');
    const found = await findBrowser(workerIdFor(account.id), docker);
    if (!found) return refuse(res, 404, '브라우저가 꺼져 있어요. 설정 › 사이트 로그인에서 다시 열어 주세요.');
    const upstream = request({host: '127.0.0.1', port: found.port, path: `/${path || 'vnc.html'}`, method: 'GET', agent: false, headers: {host: `127.0.0.1:${found.port}`, connection: 'close'}}, from => { // 연결을 남겨 두지 않음
      res.writeHead(from.statusCode || 502, {'Content-Type': from.headers['content-type'] || 'application/octet-stream', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "frame-ancestors 'self'"}); // 하루 대화창의 로그인 시트(같은 주소)에만 넣을 수 있음
      from.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) refuse(res, 502, '브라우저 화면에 닿지 못했어요.'); else res.destroy(); });
    upstream.end();
  }

  // 화면·입력 연결(웹소켓): 같은 주소에서 연 화면만(Origin 확인), 그 계정 일꾼의 컨테이너로만 이어 줌
  async function upgrade(req, socket, head, {url, account}) {
    const close = () => socket.destroy();
    let sameOrigin = false;
    try { sameOrigin = new URL(req.headers.origin).host === req.headers.host; } catch { /* Origin 없음 */ }
    if (!allowed(account) || !sameOrigin || url.pathname !== `${VIEW_PREFIX}websockify` || String(req.headers.upgrade).toLowerCase() !== 'websocket') return close();
    const found = await findBrowser(workerIdFor(account.id), docker);
    if (!found) return close();
    const upstream = connect({host: '127.0.0.1', port: found.port});
    upstream.on('connect', () => {
      const keep = ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions'];
      const lines = ['GET /websockify HTTP/1.1', `Host: 127.0.0.1:${found.port}`, 'Upgrade: websocket', 'Connection: Upgrade',
        ...keep.filter(name => req.headers[name]).map(name => `${name}: ${String(req.headers[name]).replace(/[\r\n]/g, '')}`)];
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head?.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    // 한쪽이 끝나면(끊김·오류·보내기 끝) 양쪽 다 닫음 — 반쯤 열린 연결을 남기지 않게
    const both = () => { socket.destroy(); upstream.destroy(); };
    for (const side of [socket, upstream]) for (const event of ['error', 'end', 'close']) side.on(event, both);
  }

  const access = `feature:${HUNBIS}`;
  const routes = [
    {method: 'GET', path: '/api/browser/sites', access, core: true, handle: () => ({available: available(), sites: Object.entries(SITES).map(([id, site]) => ({id, name: site.name}))})},
    {method: 'POST', path: '/api/browser/open', access, core: true, handle: ({body, account}) => open(account, body || {})},
    {method: 'POST', path: '/api/browser/type', access, core: true, handle: ({body, account}) => type(account, body || {})},
  ];
  return {routes, passthrough: {prefix: VIEW_PREFIX, handle, upgrade}, open, loginWall, type};
}
