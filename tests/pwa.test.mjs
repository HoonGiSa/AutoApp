import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import handler from '../server.mjs';

const PUBLIC = new URL('../public/', import.meta.url);

// PNG 머리(IHDR)에서 가로·세로 크기를 읽습니다.
async function pngSize(path) {
  const bytes = await readFile(new URL('.' + path, PUBLIC));
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG', path);
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

// 모든 화면의 index.html (설정 › 화면처럼 한 단계 더 들어간 하위 화면 포함)
async function screens() {
  const entries = await readdir(PUBLIC, {recursive: true});
  return entries.map(p => p.replaceAll('\\', '/')).filter(p => p.endsWith('index.html')).sort();
}

test('manifest describes the installable app and its icons match their sizes', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.webmanifest', PUBLIC), 'utf8'));
  assert.equal(manifest.name, '하루');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some(i => i.sizes === '512x512' && i.purpose === 'maskable'));
  assert.deepEqual(manifest.shortcuts.map(s => s.url), ['/hunbis/?voice'], '앱 아이콘 길게 누르기 → 음성 대화 (갤럭시 측면 버튼·루틴에서도 씀)');
  for (const icon of manifest.icons) assert.equal(await pngSize(icon.src), icon.sizes, icon.src);
  assert.equal(await pngSize('/icons/apple-touch-icon.png'), '1024x1024'); // 아이폰이 줄여 씀(애플워치 알림에서 180은 뭉개져 보였음)
});

test('every screen links the manifest and home-screen icon', async () => {
  for (const file of await screens()) {
    const html = await readFile(new URL(file, PUBLIC), 'utf8');
    // 하루 음성(/voice/)은 따로 설치하는 앱이라 자기 manifest·이름·아이콘(마이크 배지)
    const voiceApp = file === 'voice/index.html';
    for (const tag of [`rel="manifest" href="${voiceApp ? '/voice/manifest.webmanifest' : '/manifest.webmanifest'}"`, `rel="apple-touch-icon" href="/icons/${voiceApp ? 'voice-' : ''}apple-touch-icon.png"`,
      `name="apple-mobile-web-app-title" content="${voiceApp ? '하루 음성' : '하루'}"`, 'viewport-fit=cover']) {
      assert.ok(html.includes(tag), `${file}: ${tag}`);
    }
  }
});

test('the voice app installs separately: its own id, name and scope, opening straight into a voice chat', async () => {
  const manifest = JSON.parse(await readFile(new URL('voice/manifest.webmanifest', PUBLIC), 'utf8'));
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith('/icons/voice-'), '하루 앱과 구분되는 아이콘');
    assert.equal(await pngSize(icon.src), icon.sizes, icon.src);
  }
  assert.equal(await pngSize('/icons/voice-apple-touch-icon.png'), '180x180');
  const main = JSON.parse(await readFile(new URL('manifest.webmanifest', PUBLIC), 'utf8'));
  assert.notEqual(manifest.id, main.id);
  assert.notEqual(manifest.name, main.name, '말로 열 때 하루 앱과 구분되는 이름');
  assert.equal(manifest.start_url, '/voice/');
  assert.equal(manifest.scope, '/voice/');
  assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons) assert.equal(await pngSize(icon.src), icon.sizes, icon.src);
  const app = await readFile(new URL('voice/voice-app.js', PUBLIC), 'utf8');
  assert.match(app, /voice\.start\(\{auto: true, greeting: GREETING\}\)/, '열면 누르지 않고 인사 후 듣기 시작');
});

test('a solid fixed strip at the top keeps the iPhone status bar edge sharp', async () => {
  const css = await readFile(new URL('style.css', PUBLIC), 'utf8');
  const rule = css.match(/\.top-edge \{([^}]*)\}/)?.[1] || '';
  assert.match(rule, /position: fixed/);
  assert.match(rule, /top: 0/);
  assert.match(rule, /background: var\(--bg\)/);
  assert.ok(Number(rule.match(/height: (\d+)px/)?.[1]) >= 6, '1px는 iOS가 무시함 (아이폰에서 6px부터 동작 확인)');
  const shell = await readFile(new URL('shell.js', PUBLIC), 'utf8');
  assert.match(shell, /^renderTopEdge\(\);$/m);
});

test('server sends the manifest and icons with their content types', async () => {
  for (const [url, type] of [['/manifest.webmanifest', 'application/manifest+json'], ['/icons/icon-192.png', 'image/png']]) {
    const result = {};
    await handler({url, method: 'GET', headers: {host: '127.0.0.1:4317'}}, {
      writeHead(status, headers) { Object.assign(result, {status, headers}); },
      end(body) { result.body = body; },
    });
    assert.equal(result.status, 200, url);
    assert.match(result.headers['Content-Type'], new RegExp('^' + type.replace('+', '\\+')), url);
  }
});
