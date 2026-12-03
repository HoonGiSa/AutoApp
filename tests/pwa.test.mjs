import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import handler from '../server.mjs';

const PUBLIC = new URL('../public/', import.meta.url);

// PNG 머리(IHDR)에서 가로·세로 크기를 읽습니다.
async function pngSize(path) {
  const bytes = await readFile(new URL('.' + path, PUBLIC));
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG', path);
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

async function screens() {
  const dirs = (await readdir(PUBLIC, {withFileTypes: true})).filter(d => d.isDirectory()).map(d => d.name);
  return ['index.html', ...dirs.filter(d => existsSync(new URL(`${d}/index.html`, PUBLIC))).map(d => `${d}/index.html`)];
}

test('manifest describes the installable app and its icons match their sizes', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.webmanifest', PUBLIC), 'utf8'));
  assert.equal(manifest.name, '하루');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some(i => i.sizes === '512x512' && i.purpose === 'maskable'));
  for (const icon of manifest.icons) assert.equal(await pngSize(icon.src), icon.sizes, icon.src);
  assert.equal(await pngSize('/icons/apple-touch-icon.png'), '180x180');
});

test('every screen links the manifest and home-screen icon', async () => {
  for (const file of await screens()) {
    const html = await readFile(new URL(file, PUBLIC), 'utf8');
    for (const tag of ['rel="manifest" href="/manifest.webmanifest"', 'rel="apple-touch-icon" href="/icons/apple-touch-icon.png"',
      'name="apple-mobile-web-app-title" content="하루"', 'viewport-fit=cover']) {
      assert.ok(html.includes(tag), `${file}: ${tag}`);
    }
  }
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
