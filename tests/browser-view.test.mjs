import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createApp} from '../core/app.mjs';
import {browserTabs, createBrowserView, findBrowser, loginUrl, ownedBy, VIEW_PREFIX} from '../core/hunbis/browser-view.mjs';
import {workerIdFor} from '../core/hunbis/names.mjs';
import {BROWSER_IMAGE, browserState, browserWanted, removeBrowserContainers, sameSetting, workerSandbox, WORKER_SANDBOX} from '../scripts/hunbis-sync.mjs';
import {mentionsNaver, naverHint, OWN_BROWSER, reportPrompt, siteHint, takeLoginUrl} from '../core/hunbis/work.mjs';

const owner = {id: 'user-aaaa1111', role: 'member', features: ['hunbis'], status: 'active'};
const stranger = {id: 'user-bbbb2222', role: 'member', features: [], status: 'active'};

// 가짜 도커: 브라우저 컨테이너 둘(주인 일꾼 것, 다른 일꾼 것)과 명령 실행용 방 하나. 이름은 해시라 누구 것인지는 꼬리표·연결 폴더로만 알 수 있음
const container = (name, workerId, port, extra = {}) => ({Name: `/${name}`, Config: {Env: ['A=1', 'OPENCLAW_BROWSER_NOVNC_PASSWORD=view=pass'], Labels: {'openclaw.sessionKey': `agent:${workerId}:workspace:abc`}},
  Mounts: [], NetworkSettings: {Ports: {'6080/tcp': [{HostIp: '127.0.0.1', HostPort: String(port)}]}}, ...extra});
const inspected = (all, args) => JSON.stringify(all.filter(one => args.includes(one.Name.slice(1))));
// tabs: 브라우저에 열려 있는 탭 주소(배열을 넘기면 '새 탭 열기'가 여기에 더함)
const typed = []; // 가짜 도커가 받은 글자·단추 넣기 (xdotool)
const fakeDocker = (port, {containers, tabs = ['https://nid.example.com/login']} = {}) => async (args, {input} = {}) => {
  if (args.includes('xdotool')) { typed.push({how: args.slice(args.indexOf('xdotool') + 1).join(' '), input}); return ''; }
  if (args[0] === 'exec') { // 진짜 브라우저처럼: show면 그 사이트 탭이 없을 때 새로 엶
    const at = args.indexOf('show');
    if (at >= 0) {
      const want = args[at + 1] || '';
      const hostOf = url => { try { return new URL(url).hostname; } catch { return ''; } };
      if (want && !tabs.some(url => hostOf(url) === hostOf(want))) tabs.push(want);
    }
    return JSON.stringify(tabs);
  }
  const mine = workerIdFor(owner.id);
  const all = containers || [container('openclaw-sbx-browser-11aa', 'haru-work-other', 1), container('openclaw-sbx-browser-22bb', mine, port), container('openclaw-sbx-workspace-33cc', mine, 2)];
  if (args[0] === 'ps') return all.map(one => one.Name.slice(1)).join('\n');
  if (args[0] === 'inspect') return inspected(all, args);
  throw new Error('모르는 명령');
};

// 가짜 화면 창 서버: 파일 요청에는 주소를 돌려주고, 웹소켓 연결에는 받은 글을 대문자로 돌려줌
async function upstream() {
  const seen = [];
  const server = http.createServer((req, res) => { seen.push(`GET ${req.url}`); res.writeHead(200, {'Content-Type': 'text/html', 'Set-Cookie': 'x=1'}); res.end(`file:${req.url}`); });
  server.on('upgrade', (req, socket) => {
    seen.push(`WS ${req.url} ${req.headers['sec-websocket-key']} cookie=${req.headers.cookie || ''}`);
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.on('data', data => socket.write(data.toString().toUpperCase()));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {server, seen, port: server.address().port};
}

async function setup({account = owner, docker, tabs} = {}) {
  const up = await upstream();
  tabs ||= ['https://nid.example.com/login'];
  const view = createBrowserView({env: {OPENCLAW_GATEWAY_TOKEN: 'gw'}, docker: docker || fakeDocker(up.port, {tabs}), available: () => true, log: () => {},
    fetchImpl: async () => new Response('data: {"type":"response.output_text.delta","delta":"열었어요"}\n\ndata: {"type":"response.completed"}\n\n', {headers: {'content-type': 'text/event-stream'}})});
  const env = {};
  const app = createApp({modules: [], env, auth: {identify: () => ({account, sessionId: 's'}), gatePage: () => null, routes: [], enabled: true}, routes: view.routes, passthrough: [view.passthrough]});
  const server = http.createServer(app.handler).on('upgrade', app.upgrade).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  env.ALLOWED_HOSTS = `127.0.0.1:${port}`;
  return {up, view, port, tabs, close: () => { server.close(); up.server.close(); server.closeAllConnections?.(); up.server.closeAllConnections?.(); }};
}

const wsRequest = (port, {origin, path = `${VIEW_PREFIX}websockify`} = {}) => new Promise(resolve => {
  const socket = net.connect({host: '127.0.0.1', port});
  let data = '';
  socket.on('connect', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: abc123\r\nSec-WebSocket-Version: 13\r\nCookie: haru_session=secret\r\n${origin ? `Origin: ${origin}\r\n` : ''}\r\n`));
  socket.on('data', chunk => {
    data += chunk;
    if (data.includes('101') && !data.includes('HELLO')) socket.write('hello');
    if (data.includes('HELLO')) { socket.destroy(); resolve(data); }
  });
  socket.on('close', () => resolve(data));
  socket.on('error', () => resolve(data));
});

test('the browser container of a worker is found by its label or mounted folder, never another worker\'s', async () => {
  const mine = workerIdFor(owner.id);
  assert.deepEqual(await findBrowser(mine, fakeDocker(6080)), {port: 6080, password: 'view=pass', name: 'openclaw-sbx-browser-22bb'});
  assert.equal(await findBrowser(workerIdFor(stranger.id), fakeDocker(6080)), null, '다른 일꾼의 컨테이너는 못 찾음');
  assert.equal(await findBrowser(mine, fakeDocker(6080, {containers: [container('openclaw-sbx-workspace-33cc', mine, 2)]})), null, '명령 실행용 방은 아님');
  assert.equal(await findBrowser(mine, fakeDocker(6080, {containers: [container('openclaw-sbx-browser-1', `${mine}x`, 5)]})), null, '이름이 비슷한 일꾼 것도 아님');
  const byMount = container('openclaw-sbx-browser-2', '', 7, {Config: {Env: ['OPENCLAW_BROWSER_NOVNC_PASSWORD=p'], Labels: {}}, Mounts: [{Source: `C:\\state\\workspace-${mine}\\.browser-profile`}]});
  assert.deepEqual(await findBrowser(mine, fakeDocker(0, {containers: [byMount]})), {port: 7, password: 'p', name: 'openclaw-sbx-browser-2'}, '꼬리표가 없으면 연결된 폴더로');
  assert.equal(ownedBy(byMount, 'haru-work-zz'), false);
  assert.equal(await findBrowser(mine, async () => { throw new Error('도커 꺼짐'); }), null);
});

test('the view files and the screen connection reach only the signed-in account\'s own browser', async () => {
  const t = await setup();
  try {
    const page = await fetch(`http://127.0.0.1:${t.port}${VIEW_PREFIX}app/ui.js`);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), 'file:/app/ui.js');
    assert.equal(page.headers.get('set-cookie'), null, '컨테이너가 준 쿠키는 넘기지 않음');
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(`http://127.0.0.1:${t.port}${VIEW_PREFIX}`)).status, 200, '빈 주소는 화면 창 첫 파일');
    assert.equal((await fetch(`http://127.0.0.1:${t.port}${VIEW_PREFIX}a%2F..%2F..%2Fetc`)).status, 400, '이상한 주소는 거절');
    assert.equal((await fetch(`http://127.0.0.1:${t.port}${VIEW_PREFIX}x?y=1`, {method: 'POST'})).status, 405);
    assert.ok(t.up.seen.every(line => !line.includes('..')), '위 폴더로 나가는 주소는 안 넘어감');

    const ok = await wsRequest(t.port, {origin: `http://127.0.0.1:${t.port}`});
    assert.match(ok, /101 Switching Protocols/);
    assert.match(ok, /HELLO/, '양쪽으로 이어짐');
    const ws = t.up.seen.find(line => line.startsWith('WS'));
    assert.match(ws, /^WS \/websockify abc123 cookie=$/, '하루 로그인 쿠키는 컨테이너로 안 넘어감');

    assert.equal(await wsRequest(t.port, {origin: 'http://evil.example'}), '', '다른 사이트에서 연 연결은 끊음');
    assert.equal(await wsRequest(t.port, {}), '', 'Origin이 없어도 끊음');
    assert.equal(await wsRequest(t.port, {origin: `http://127.0.0.1:${t.port}`, path: `${VIEW_PREFIX}other`}), '');

    const opened = await t.view.open(owner, {site: 'naver'});
    assert.equal(opened.password, 'view=pass');
    assert.equal(opened.host, 'nid.naver.com', '주소창이 없는 브라우저라 사이트 주소를 함께 돌려줌');
    assert.ok(t.tabs.includes('https://nid.naver.com/nidlogin.login'), '일꾼이 주소를 안 열었어도 서버가 직접 엶');
    assert.match(opened.view, /^\/browser-view\/vnc\.html\?autoconnect=1.*path=websockify$/);
    await assert.rejects(t.view.open(owner, {site: 'bank'}), {status: 400});
    const now = await t.view.open(owner, {});
    assert.deepEqual([now.site, now.password], ['', 'view=pass'], '사이트를 안 정하면 브라우저가 지금 보고 있는 화면 그대로');
  } finally {
    t.close();
  }
});

test('the login screen comes back even when the browser was restarted, and a blank screen is never shown', async () => {
  const tabs = ['about:blank'];
  const t = await setup({docker: null, tabs});
  try {
    await assert.rejects(t.view.open(owner, {}), {status: 409}, '기억한 주소도 열린 화면도 없으면 빈 화면 대신 안내');
    assert.equal(t.view.loginWall(owner.id, 'http://192.168.0.1/login'), false);
    assert.equal(t.view.loginWall(owner.id, 'https://nid.naver.com/nidlogin.login?url=https%3A%2F%2Fshopping.naver.com%2Fcart'), true);
    const opened = await t.view.open(owner, {});
    assert.equal(opened.password, 'view=pass');
    assert.deepEqual(tabs, ['about:blank', 'https://nid.naver.com/nidlogin.login?url=https%3A%2F%2Fshopping.naver.com%2Fcart'], '사라진 로그인 화면을 일꾼 없이 다시 엶(탭은 닫지 않음 — 다 닫히면 브라우저가 꺼짐)');
    await t.view.open(owner, {});
    assert.equal(tabs.length, 2, '이미 그 사이트 화면이면 또 열지 않음');
  } finally { t.close(); }
  assert.equal(loginUrl('https://user:pw@example.com/'), '');
  assert.equal(loginUrl('https://host.docker.internal/x'), '');
  assert.equal(loginUrl('https://10.0.0.1/'), '');
  assert.equal(loginUrl('javascript:alert(1)'), '');
  assert.equal(loginUrl(' https://login.coupang.com/login/login.pang '), 'https://login.coupang.com/login/login.pang');
  assert.deepEqual(await browserTabs('x', async () => { throw new Error('꺼짐'); }), null);
  assert.deepEqual(takeLoginUrl('쿠팡 로그인이 필요해요.\n장바구니 화면까지 갔어요.\n로그인 주소: https://login.coupang.com/login'), {text: '쿠팡 로그인이 필요해요.\n장바구니 화면까지 갔어요.', url: 'https://login.coupang.com/login'});
  assert.deepEqual(takeLoginUrl('다 했어요.'), {text: '다 했어요.', url: ''});
  assert.match(siteHint(), /맨 마지막 줄\*\*에 "로그인 주소:/);
});

test('what the user writes in the sheet is typed into their own browser, never left on a command line', async () => {
  const t = await setup();
  typed.length = 0;
  try {
    assert.deepEqual(await t.view.type(owner, {text: 'my id 한글'}), {ok: true});
    assert.deepEqual(typed.at(-1), {how: 'type --delay 25 --file -', input: 'my id 한글'}, '글은 표준 입력으로만');
    await t.view.type(owner, {key: 'enter'});
    assert.equal(typed.at(-1).how, 'key --clearmodifiers Return');
    await assert.rejects(t.view.type(owner, {key: 'ctrl+w'}), {status: 400}, '정해 둔 단추만');
    await assert.rejects(t.view.type(owner, {text: ''}), {status: 400});
    await assert.rejects(t.view.type(owner, {text: 'a'.repeat(501)}), {status: 400});
    await assert.rejects(t.view.type(owner, {text: 'a' + String.fromCharCode(10) + 'b'}), {status: 400}, '줄바꿈 같은 제어 문자는 안 받음');
    const response = await fetch(`http://127.0.0.1:${t.port}/api/browser/type`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({key: 'tab'})});
    assert.equal(response.status, 200);
  } finally { t.close(); }
  const off = await setup({docker: async () => ''});
  try { await assert.rejects(off.view.type(owner, {text: 'x'}), {status: 404}); } finally { off.close(); }
});

test('accounts without Haru, or without a running browser, get nothing', async () => {
  const noHaru = await setup({account: stranger});
  try {
    assert.equal((await fetch(`http://127.0.0.1:${noHaru.port}${VIEW_PREFIX}vnc.html`)).status, 401);
    assert.equal(await wsRequest(noHaru.port, {origin: `http://127.0.0.1:${noHaru.port}`}), '');
  } finally { noHaru.close(); }
  const off = await setup({docker: async () => ''});
  try {
    assert.equal((await fetch(`http://127.0.0.1:${off.port}${VIEW_PREFIX}vnc.html`)).status, 404);
    await assert.rejects(off.view.open(owner, {site: 'naver'}), {status: 502});
  } finally { off.close(); }
});

test('Haru sync gives each worker its own browser when the image is there, and never the host browser with it', () => {
  const boxed = workerSandbox('C:\\state\\workspace-w1', {browser: true});
  assert.deepEqual(boxed.browser, {enabled: true, image: BROWSER_IMAGE, allowHostControl: false, binds: ['C:\\state\\workspace-w1\\.browser-profile:/tmp/openclaw-home/.chrome:rw']});
  assert.equal(boxed.docker.network, 'none', '명령 실행용 방은 그대로 인터넷 없음');
  assert.deepEqual(boxed.docker.tmpfs, ['/tmp', '/var/tmp', '/run', '/workspace/.browser-profile'], '방 안에서는 프로필 폴더(로그인 쿠키)가 빈 폴더로 보임');
  assert.equal(WORKER_SANDBOX.docker.tmpfs, undefined);
  assert.equal(workerSandbox('C:\\x'), WORKER_SANDBOX);
  assert.equal(browserState({env: {HARU_WORKER_BROWSER: '0'}, exists: () => true, run: () => 'ok'}), 'missing');
  const asked = [];
  assert.equal(browserState({env: {}, exists: () => true, run: (_cmd, args) => { asked.push(args[2]); return 'ok'; }}), 'ready');
  assert.deepEqual(asked, [BROWSER_IMAGE]);
  assert.equal(browserWanted('ready', {}), true);
  assert.equal(browserWanted('missing', {sandbox: {browser: {enabled: true}}}), false);
  assert.equal(browserWanted('unknown', {sandbox: {browser: {enabled: true}}}), true, '도커가 꺼져 있어 모르면 지금 설정대로');
  assert.equal(browserWanted('unknown', {sandbox: {browser: {allowHostControl: true}}}), false);
  const removed = [];
  const all = [container('openclaw-sbx-browser-1', 'haru-work-aa', 1), container('openclaw-sbx-browser-2', 'haru-work-bb', 2), container('openclaw-sbx-workspace-3', 'haru-work-aa', 3)];
  const run = (_cmd, args) => {
    if (args[0] === 'ps') return all.map(one => one.Name.slice(1)).join('\n');
    if (args[0] === 'inspect') return inspected(all, args);
    removed.push(args.at(-1));
    return '';
  };
  assert.equal(removeBrowserContainers('haru-work-aa', {run}), 1);
  assert.deepEqual(removed, ['openclaw-sbx-browser-1'], '그 일꾼의 브라우저 컨테이너만 지움(명령 실행용 방·다른 일꾼 것은 그대로)');
});

test('the worker browser image keeps the browser off the mini server, the home network and Tailscale', () => {
  const dir = new URL('../scripts/worker-browser/', import.meta.url);
  const pac = readFileSync(new URL('block-private.pac', dir), 'utf8');
  const addresses = {'example.com': '93.184.216.34', 'www.naver.com': '223.130.192.247', 'rebind.example': '192.168.0.10', 'ts.example': '100.101.102.103', 'docker.example': '192.168.65.254'};
  const toNumber = ip => ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
  const isInNet = (ip, net, mask) => ((toNumber(ip) & toNumber(mask)) >>> 0) === ((toNumber(net) & toNumber(mask)) >>> 0);
  const dnsResolve = host => (/^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : addresses[host] || null);
  const find = new Function('dnsResolve', 'isInNet', `${pac}; return FindProxyForURL;`)(dnsResolve, isInNet);
  for (const host of ['example.com', 'www.naver.com', '8.8.8.8']) assert.equal(find(`https://${host}/`, host), 'DIRECT', host);
  for (const host of ['host.docker.internal', 'gateway.docker.internal', 'minipc', 'printer.local', 'box.tail1234.ts.net', '192.168.0.1', '10.1.2.3', '172.20.0.1', '169.254.169.254', '100.64.0.1',
    '127.0.0.1', '0.0.0.0', '[::1]', 'fe80::1', 'rebind.example', 'ts.example', 'docker.example', 'unknown.example']) assert.match(find(`http://${host}/`, host), /^PROXY 127\.0\.0\.1:9$/, host);
  const dockerfile = readFileSync(new URL('Dockerfile', dir), 'utf8');
  assert.match(dockerfile, /COPY chromium-shim\.sh \/usr\/local\/bin\/chromium/);
  assert.ok(dockerfile.includes(`docker build -t ${BROWSER_IMAGE} `), '안내의 꼬리표와 하루 동기화의 이미지 이름이 같음');
  assert.match(readFileSync(new URL('chromium-shim.sh', dir), 'utf8'), /exec \/usr\/bin\/chromium --proxy-pac-url=/);
});

test('the worker gets the own-browser Naver rules only when Naver comes up', () => {
  assert.equal(mentionsNaver('블로그 글 써 줘'), false);
  assert.equal(mentionsNaver('네이버에서 볼펜 담아 줘'), true);
  const site = siteHint();
  assert.match(site, /profile·target은 지정하지 않음/);
  assert.match(site, /그 로그인 화면을 연 채로/, '어느 사이트든 로그인 화면에서 멈추고 보고');
  assert.match(site, /마지막 단추 바로 앞에서 멈추고/);
  const hint = naverHint(OWN_BROWSER);
  assert.match(hint, /search\.naver\.com/);
  assert.match(hint, /직접 정해요/, '찾는 방법은 한정하지 않음(사용자 결정)');
  assert.match(hint, /정렬.*search\.shopping\.naver\.com/, '쇼핑 검색 화면의 정렬도 쓸 수 있음');
  assert.doesNotMatch(hint, /끝나는 곳만/, '일꾼 전용 브라우저에서는 갈 곳을 한정하지 않음');
  assert.doesNotMatch(hint, /\(own\)|마지막 단추/, '같이 쓰는 규칙은 siteHint에만');
  assert.match(naverHint('haru-shop'), /마지막 단추 바로 앞에서 멈추고/, '옛 프로필 방식은 규칙을 함께');
  assert.match(reportPrompt({task: 't', ok: true, text: '쿠팡 로그인이 필요해요.'}), /\[로그인 화면 열기\]/);
  assert.doesNotMatch(reportPrompt({task: 't', ok: true, text: '다 했어요.'}), /로그인 화면 열기/);
});

test('하루 동기화: 오픈클로가 키 순서를 바꿔 저장해도 같은 설정으로 봄 (아니면 서버를 켤 때마다 브라우저를 지움)', () => {
  const wanted = workerSandbox('C:/state/workspace-w1', {browser: true});
  const stored = {...wanted, browser: {allowHostControl: wanted.browser.allowHostControl, enabled: true, image: wanted.browser.image, binds: wanted.browser.binds}};
  assert.notEqual(JSON.stringify(stored), JSON.stringify(wanted));
  assert.equal(sameSetting(stored, wanted), true);
  assert.equal(sameSetting({...stored, browser: {...stored.browser, image: 'other:1'}}, wanted), false);
  assert.equal(sameSetting(undefined, wanted), false);
  assert.equal(sameSetting(['a', 'b'], ['b', 'a']), false);
});

test('하루 동기화는 브라우저의 임의 스크립트 실행을 끔 (로그인한 사이트의 쿠키·저장소를 스크립트로 못 꺼내게)', async () => {
  const sync = await import('../scripts/hunbis-sync.mjs');
  assert.equal(sync.BROWSER_EVALUATE, false);
});
