import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

// 화면 스타일 규칙 (AGENTS.md "화면 스타일 규칙"):
// - 색·그림자 값은 public/style.css의 디자인 값에만 적고, 화면별 CSS는 변수만 씁니다.
// - 디자인 값의 색은 light-dark(라이트, 다크)로 한 줄에 짝지어 적습니다.

const PUBLIC = new URL('../public/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

function cssFiles(dir) {
  return readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(path);
    return entry.name.endsWith('.css') ? [path] : [];
  });
}

const RAW_COLOR = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i;

test('screen CSS files use design variables instead of raw colors', () => {
  const pages = cssFiles(PUBLIC).filter(path => !path.endsWith(join('public', 'style.css')));
  assert.ok(pages.length >= 4, 'expected per-screen CSS files');
  for (const path of pages) {
    readFileSync(path, 'utf8').split('\n').forEach((line, index) => {
      const code = line.replace(/\/\*.*?\*\//g, '');
      assert.ok(!RAW_COLOR.test(code), `${path}:${index + 1} has a raw color: ${line.trim()}`);
    });
  }
});

test('every color token in the common stylesheet pairs light and dark values', () => {
  const css = readFileSync(join(PUBLIC, 'style.css'), 'utf8');
  const root = css.slice(css.indexOf(':root {'), css.indexOf('\n}', css.indexOf(':root {')));
  const colorTokens = [...root.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].filter(([, name, value]) => RAW_COLOR.test(value) && !name.startsWith('--shadow'));
  for (const [, name, value] of colorTokens) {
    assert.match(value.trim(), /^light-dark\(/, `${name} should be light-dark(라이트, 다크)`);
  }
  // 색은 다크 블록에서 따로 정하지 않습니다 (그림자처럼 색이 아닌 값만 허용).
  const dark = css.slice(css.indexOf(":root[data-theme='dark'] {"));
  const darkBlock = dark.slice(0, dark.indexOf('}'));
  assert.ok(!RAW_COLOR.test(darkBlock), 'dark block should not define colors');
});

test('time and weather background tones pair light and dark values', () => {
  const css = readFileSync(join(PUBLIC, 'style.css'), 'utf8');
  const blocks = [...css.matchAll(/^\[data-(time|weather)='([a-z]+)'\] \{([^}]*)\}/gm)];
  assert.deepEqual(blocks.filter(b => b[1] === 'time').map(b => b[2]), ['base', 'dawn', 'morning', 'day', 'evening', 'night']);
  assert.deepEqual(blocks.filter(b => b[1] === 'weather').map(b => b[2]), ['cloudy', 'rain', 'snow']);
  for (const [, , name, body] of blocks) {
    for (const [, token, value] of body.matchAll(/(--glow-[0-9]):\s*([^;]+);/g)) {
      // 시간대·날씨 톤은 light-dark 짝, 기본 톤 견본은 기본 값(--glow-base-n)을 가리킵니다.
      assert.match(value.trim(), /^(light-dark\(#[0-9a-f]{6}, #[0-9a-f]{6}\)|var\(--glow-base-[1-3]\))$/, `${name} ${token}`);
    }
  }
});
