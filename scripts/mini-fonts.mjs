// 미니앱이 골라 쓰는 글씨체를 미니서버에 받아 둠 (한 번만: node scripts/mini-fonts.mjs, 더하거나 바꾸면 다시)
// 모두 자유롭게 쓸 수 있는 글꼴(SIL Open Font License) — 구글 글꼴과 갈무리. 용량이 커서(30MB쯤) git에 넣지 않고 data/mini-fonts/에 둠.
// 구글 글꼴은 글자 묶음마다 작은 파일로 나눠 줌(unicode-range) → 폰은 화면에 나온 글자의 묶음만 받아 빨리 뜸.
import {mkdir, rename, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {FONTS, FONTS_DIR} from '../core/hunbis/mini-fonts.mjs';

const dir = process.env.HARU_MINI_FONTS || FONTS_DIR;
const next = `${dir}.new`;
const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'; // 구글은 브라우저를 보고 woff2를 줌
const get = async url => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch(url, {headers: {'User-Agent': AGENT}, signal: AbortSignal.timeout(30000)});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response;
    } catch (error) {
      if (attempt >= 3) throw new Error(`${new URL(url).host}: ${error.message}`);
    }
  }
};

await rm(next, {recursive: true, force: true});
await mkdir(next, {recursive: true});
const faces = [];
let bytes = 0;
const save = async (url, file) => {
  const data = Buffer.from(await (await get(url)).arrayBuffer());
  if (data.subarray(0, 4).toString() !== 'wOF2') throw new Error(`${file}: 글꼴 파일이 아니에요`);
  await writeFile(join(next, file), data);
  bytes += data.length;
};
for (const font of FONTS) {
  if (font.url) {
    const file = `${font.key}-400-0.woff2`;
    await save(font.url, file);
    faces.push({family: font.family, weight: 400, file, range: ''});
  } else {
    const css = await (await get(`https://fonts.googleapis.com/css2?family=${font.google}&display=swap`)).text();
    const found = [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map(([, body], i) => {
      const weight = Number(/font-weight:\s*(\d+)/.exec(body)?.[1] || 400);
      return {url: /url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2)\)/.exec(body)?.[1], weight, range: /unicode-range:\s*([^;]+)/.exec(body)?.[1].replace(/\s+/g, '') || '', file: `${font.key}-${weight}-${i}.woff2`};
    }).filter(face => face.url);
    if (!found.length) throw new Error(`${font.family}: 목록을 읽지 못했어요`);
    for (let i = 0; i < found.length; i += 12) await Promise.all(found.slice(i, i + 12).map(face => save(face.url, face.file)));
    faces.push(...found.map(({weight, range, file}) => ({family: font.family, weight, file, range})));
  }
  console.log(`${font.family}: 받음`);
}
await writeFile(join(next, 'faces.json'), JSON.stringify(faces));
await rm(dir, {recursive: true, force: true});
await rename(next, dir);
console.log(`글씨체 ${FONTS.length}종, 파일 ${faces.length}개, ${(bytes / 1024 / 1024).toFixed(1)}MB → ${dir}`);
