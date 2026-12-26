import {spawn} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {findBrowser} from '../pdf.mjs';
import {framePage} from './mini-frame.mjs';
import {cleanAlarms, expandAlarm} from './mini-notify.mjs';
import {sampleSources} from './mini-sources.mjs';

// 만든 미니앱을 사용자에게 주기 전에 미니서버의 엣지로 한 번 열어 봄(화면 없이, 임시 프로필, 인터넷 끊음):
// 스크립트 오류, 빈 화면, 옆으로 넘침, 입력칸을 채우고 버튼을 눌렀을 때의 오류를 찾아 만드는 비서에게 돌려줌.
// 그때 찍은 화면(처음·눌러 본 뒤)도 돌려줌 → 만드는 비서가 자기가 만든 모습을 보고 한 번 다듬음 (겹친 글·잘린 글은 코드만 봐서는 모름).
// 창구(window.haru)는 진짜와 같은 코드이고, 하루 대신 여기서 답함(저장은 메모리에만).

const TIMEOUT_MS = 45 * 1000;
const POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'">`;
const inScript = value => JSON.stringify(value ?? null).replace(/</g, '\\u003c');
// deny: 하루 자료(날씨·일정·길)를 못 받을 때도 앱이 되는지
const host = (data, deny = false) => `<script>(() => {
  const samples = ${inScript(sampleSources())}, deny = ${deny};
  let value = ${inScript(data)}, bells = []; window.__saves = []; window.__alarms = []; window.__ai = []; window.__value = () => value ?? null;
  addEventListener('message', ({data: m}) => {
    // 유튜브·지도 자리: 진짜는 하루 화면이 얹으므로 여기서는 자리만 표시 (찍은 화면에서 비어 보이지 않게)
    if (m?.haru === 1 && m.call === 'map') { const s = m.arg?.set || {}; window.__maps = {...window.__maps, [m.arg.key]: s}; for (const p of s.pins || []) if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lng)) window.__ai.push('haru.map의 핀에 lat·lng(숫자)가 없어요.'); }
    if (m?.haru === 1 && m.call === 'place') {
      document.querySelectorAll('.haru-try-place').forEach(n => n.remove());
      for (const it of m.arg?.items || []) { const n = Object.assign(document.createElement('div'), {className: 'haru-try-place', textContent: it.kind === 'map' ? '🗺️ 카카오 지도 (핀 ' + (window.__maps?.[it.id]?.pins?.length || 0) + '개: ' + (window.__maps?.[it.id]?.pins || []).slice(0, 4).map(p => p.name || '').join(', ') + ')' : '▶ 유튜브'}); n.style.cssText = 'position:absolute;z-index:99999;display:grid;place-items:center;box-sizing:border-box;padding:8px;background:#dfe9dc;color:#456;font:14px sans-serif;text-align:center;left:' + it.x + 'px;top:' + it.y + 'px;width:' + it.w + 'px;height:' + it.h + 'px'; document.documentElement.append(n); }
    }
    if (m?.haru !== 1 || !m.call || !m.id) return;
    let answer = true;
    if (m.call === 'load') answer = value;
    if (m.call === 'me') answer = {id: 'me00000001', name: '나'};
    if (m.call === 'people') answer = [{id: 'me00000001', name: '나'}, {id: 'you0000002', name: '가족'}];
    if (m.call === 'alarms') { if (m.arg?.items !== undefined) { bells = m.arg.items; window.__alarms.push(JSON.stringify(bells ?? null)); } answer = {items: bells, count: bells?.length || 0, on: true, next: null}; }
    if (m.call === 'here') { if (deny) { setTimeout(() => postMessage({haru: 1, id: m.id, ok: false, error: '위치를 알 수 없어요. 휴대폰 설정에서 하루의 위치 권한을 켜 주세요.'}, '*'), 5); return; } answer = {lat: 37.5665, lng: 126.978, accuracy: 25}; }
    if (m.call === 'addressAt') answer = {address: '서울 중구 세종대로 110', name: '시험 건물'};
    if (m.call === 'places') answer = [{name: '시험 식당', address: '서울 중구 세종대로 1', lat: 37.5563, lng: 126.9723, phone: '02-000-0000', category: '음식점', url: 'https://place.map.kakao.com/1'}, {name: '시험 카페 이름이 조금 긴 곳', address: '서울 중구 남대문로 2', lat: 37.5601, lng: 126.9768, category: '카페', url: 'https://place.map.kakao.com/2'}];
    if (m.call === 'ai') {
      const like = m.arg?.like; window.__ai.push(typeof m.arg?.text === 'string' && m.arg.text.trim() ? '' : '부탁할 글(첫 값)이 비어 있어요.');
      if (m.arg?.photos !== undefined && !(Array.isArray(m.arg.photos) && m.arg.photos.length <= 4 && m.arg.photos.every(p => /^data:image/.test(p)))) window.__ai.push('photos는 고른 사진 파일의 목록(4장까지)이에요.');
      if (deny) { setTimeout(() => postMessage({haru: 1, id: m.id, ok: false, error: '오늘 이 앱에서 쓸 수 있는 AI 20번을 다 썼어요. 밤 12시에 다시 채워져요.'}, '*'), 5); return; }
      answer = like === undefined ? '시험으로 넣은 AI의 답이에요. 두부와 애호박으로 된장찌개를 끓여 보세요. 20분이면 충분해요.' : like;
    }
    if (m.call === 'source') {
      if (deny || !samples[m.arg?.what]) { setTimeout(() => postMessage({haru: 1, id: m.id, ok: false, error: '내 일정을 보는 것을 허락하지 않았어요.'}, '*'), 5); return; }
      answer = samples[m.arg.what];
    }
    if (m.call === 'save') { value = m.arg?.value; window.__saves.push(JSON.stringify(value ?? null).length); }
    setTimeout(() => postMessage({haru: 1, id: m.id, ok: true, value: answer}, '*'), 5);
  });
})();</script>`;

// 화면 안에서 해 보는 것: 입력칸을 채우고 보이는 버튼을 차례로 누름 (한 버튼에 한 번, 25번까지)
const POKE = `(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const seen = new Set();
  const shown = n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !n.disabled; };
  // 사진 고르기도 해 봄 (작은 시험 그림)
  const pick = async () => { for (const n of document.querySelectorAll('input[type=file]')) {
    if (n.dataset.tried || (n.accept && !/image/.test(n.accept))) continue;
    n.dataset.tried = '1';
    const c = Object.assign(document.createElement('canvas'), {width: 60, height: 80}); c.getContext('2d').fillRect(5, 5, 40, 50);
    const box = new DataTransfer(); box.items.add(new File([await new Promise(r => c.toBlob(r, 'image/jpeg'))], '시험.jpg', {type: 'image/jpeg'}));
    n.files = box.files; n.dispatchEvent(new Event('input', {bubbles: true})); n.dispatchEvent(new Event('change', {bubbles: true}));
    await wait(500);
  } };
  const fill = () => { for (const n of document.querySelectorAll('input, textarea, select')) {
    if (!shown(n) || n.value) continue;
    const text = {number: '3', date: '2026-01-02', time: '09:30', month: '2026-01', color: '#336699', url: 'https://example.com', email: 'a@example.com', tel: '010-0000-0000'}[n.type] || '시험';
    if (['checkbox', 'radio', 'file', 'range', 'button', 'submit', 'hidden'].includes(n.type)) continue;
    if (n.tagName === 'SELECT') { if (n.options.length) n.selectedIndex = n.options.length - 1; } else n.value = text;
    n.dispatchEvent(new Event('input', {bubbles: true})); n.dispatchEvent(new Event('change', {bubbles: true}));
  } };
  for (let i = 0; i < 25; i++) {
    await pick();
    fill();
    const next = [...document.querySelectorAll('button, input[type=checkbox], [role=button]')].filter(shown).find(n => !seen.has((n.id || '') + (n.className || '') + (n.textContent || n.name || '').trim()));
    if (!next) break;
    seen.add((next.id || '') + (next.className || '') + (next.textContent || next.name || '').trim());
    next.click();
    await wait(60);
  }
  return seen.size;
})()`;
const LOOK = `JSON.stringify({text: document.body.innerText.trim().length, draws: document.querySelectorAll('canvas, svg, img, input, button').length, wide: document.documentElement.scrollWidth, saves: window.__saves, alarms: window.__alarms, ai: window.__ai.length})`;
// 앱이 맡긴 알림이 서버의 규칙에 맞는지, 저장한 내용으로 풀어낼 수 있는지
const wrongAlarms = ({given, value}) => [...new Set(given)].flatMap((text, i, all) => { try { const specs = cleanAlarms(JSON.parse(text)); return i < all.length - 1 ? [] : specs.flatMap(spec => expandAlarm(spec, value).wrong.slice(0, 1)); } catch (error) { return [error.message]; } });

export function createMiniTry({env = process.env, browser = findBrowser(env), spawnImpl = spawn, timeoutMs = TIMEOUT_MS} = {}) {
  let queue = Promise.resolve(); // 한 번에 하나씩

  async function open(html, {hue, datas, head}) {
    const dir = await mkdtemp(join(tmpdir(), 'haru-mini-'));
    const profile = join(dir, 'profile');
    const child = spawnImpl(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {stdio: 'ignore', windowsHide: true});
    const problems = new Set();
    const shots = []; // [{when, data(JPEG base64)}]
    let socket;
    const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });
    try {
      let port = '';
      for (let i = 0; i < 100 && !port; i += 1) { await wait(100); port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0]; }
      const pages = await fetch(`http://127.0.0.1:${port}/json`).then(response => response.json());
      socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl);
      await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
      let n = 0;
      const waiting = new Map();
      const saw = new Set();
      socket.onmessage = ({data}) => {
        const message = JSON.parse(data);
        if (message.id) { waiting.get(message.id)?.(message.result || {}); waiting.delete(message.id); }
        if (message.method === 'Runtime.exceptionThrown') { const d = message.params.exceptionDetails; saw.add(`${(d.exception?.description || d.text || '').split('\n')[0].slice(0, 200)}`); }
      };
      const send = (method, params = {}) => new Promise(resolve => { waiting.set(++n, resolve); socket.send(JSON.stringify({id: n, method, params})); });
      const run = expression => send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true}).then(result => result.result?.value);
      await send('Page.enable');
      await send('Runtime.enable');
      await send('Emulation.setDeviceMetricsOverride', {width: 375, height: 720, deviceScaleFactor: 1, mobile: true});
      const shoot = async when => { const {data} = await send('Page.captureScreenshot', {format: 'jpeg', quality: 80}); if (data) shots.push({when, data}); };
      const single = datas.filter(([, , deny]) => !deny).length === 1;
      for (const [name, value, deny] of datas) {
        const file = join(dir, 'app.html');
        await writeFile(file, framePage(html, {hue, head: POLICY + host(value, deny) + head}), 'utf8');
        saw.clear();
        await send('Page.navigate', {url: pathToFileURL(file).href});
        await wait(900);
        const first = JSON.parse(await run(LOOK) || 'null');
        for (const error of saw) problems.add(`${name} 열었을 때 오류: ${error}`);
        if (!first || (!first.text && !first.draws)) problems.add(`${name} 열었을 때 화면이 비어 있어요.`);
        else {
          if (first.wide > 385) problems.add(`화면이 옆으로 넘쳐요(폭 375px에서 ${first.wide}px).`);
          if (value === null && first.alarms.some(text => text !== '[]')) problems.add('처음 열기만 했는데 haru.alarms로 알림을 걸어요. 사용자가 켰을 때만 거세요.');
          if (first.ai) problems.add(`${name} 열기만 했는데 haru.ai를 불러요. 사용자가 단추를 눌렀을 때만 부르세요(저절로 부르면 거절돼요).`);
          if (first.saves.length) problems.add(`${name} 열기만 했는데 haru.save를 불러요. 사용자가 바꿨을 때만 저장하세요.`);
        }
        if (!deny && (value !== null || single)) await shoot(`${name} 열었을 때`);
        saw.clear();
        await run(POKE);
        await wait(300);
        for (const problem of wrongAlarms(JSON.parse(await run('JSON.stringify({given: window.__alarms, value: window.__value()})') || '{"given":[]}'))) problems.add(problem);
        for (const problem of JSON.parse(await run('JSON.stringify(window.__ai)') || '[]')) if (problem) problems.add(problem.startsWith('haru.') ? problem : `haru.ai: ${problem}`);
        if (single && !deny) await shoot('입력칸을 채우고 버튼들을 눌러 본 뒤');
        for (const error of saw) problems.add(`${deny ? `${name} ` : ''}버튼을 눌러 보니 오류: ${error}`);
      }
      return Object.assign([...problems].slice(0, 8), {shots});
    } finally {
      try { socket?.close(); } catch { /* 이미 닫힘 */ }
      child.kill();
      await wait(300);
      await rm(dir, {recursive: true, force: true, maxRetries: 8, retryDelay: 300}).catch(() => {});
    }
  }

  // → 문제 목록(없으면 []), 목록의 shots에 찍은 화면. 브라우저가 없거나 시험 자체가 안 되면 null(시험 못 함 — 만든 앱은 그대로 씀)
  function check(html, {hue = 'mint', data = null, head = ''} = {}) {
    if (!browser) return Promise.resolve(null);
    const datas = [['처음', null], ...(data === null ? [] : [['지금 내용으로', data]]),
      ...(/\.\s*(?:weather|events|trips|arrivals|ai|here)\s*\(/.test(html) ? [['하루 자료나 AI의 답을 받지 못할 때', data, true]] : [])];
    const work = queue.then(() => {
      let timer;
      return Promise.race([open(html, {hue, datas, head}), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('시간 초과')), timeoutMs); })]).finally(() => clearTimeout(timer));
    }).catch(() => null);
    queue = work;
    return work;
  }
  return {available: Boolean(browser), check};
}
