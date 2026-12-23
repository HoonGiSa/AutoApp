import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ApiError} from '../errors.mjs';

// 미니앱이 골라 쓰는 글씨체 (2026-12-23 사용자 요청). 파일은 scripts/mini-fonts.mjs가 data/mini-fonts/에 받아 둠(git 제외, 모두 OFL 글꼴).
// 앱 코드에 글씨체 이름이 나오면 하루 서버가 그 @font-face만 틀에 넣어 줌. 폰은 화면에 나온 글자 묶음만 /api/mini/font에서 받음(1년 저장).
// 가둔 틀은 출처가 없어 로그인 쿠키 없이 받으러 옴 → 그 주소만 누구나 받을 수 있게 둠(공개 글꼴 파일뿐). 틀의 정책도 그 주소 하나만 허락.

export const FONTS_DIR = fileURLToPath(new URL('../../data/mini-fonts', import.meta.url));
export const FONT_PATH = '/api/mini/font';

// feel: 만드는 비서에게 알려 줄 느낌. google: 구글 글꼴 이름, url: 다른 곳에서 받는 것
export const FONTS = [
  {key: 'jua', family: 'Jua', google: 'Jua', feel: '동글동글하고 굵은 간판체 — 아이·간식·게임 제목'},
  {key: 'dongle', family: 'Dongle', google: 'Dongle:wght@400;700', feel: '작고 동그란 귀여운 글씨(다른 글꼴보다 1.4배쯤 크게 써야 함)'},
  {key: 'gaegu', family: 'Gaegu', google: 'Gaegu:wght@400;700', feel: '아이가 연필로 쓴 손글씨'},
  {key: 'melody', family: 'Hi Melody', google: 'Hi+Melody', feel: '둥글고 가벼운 손글씨 — 일기·쪽지'},
  {key: 'gamja', family: 'Gamja Flower', google: 'Gamja+Flower', feel: '삐뚤빼뚤 정다운 손글씨'},
  {key: 'pen', family: 'Nanum Pen Script', google: 'Nanum+Pen+Script', feel: '펜으로 흘려 쓴 손글씨 — 메모·편지(1.3배쯤 크게)'},
  {key: 'singleday', family: 'Single Day', google: 'Single+Day', feel: '납작하고 장난스러운 글씨'},
  {key: 'dohyeon', family: 'Do Hyeon', google: 'Do+Hyeon', feel: '각진 복고풍 간판체 — 기록판·점수'},
  {key: 'blackhan', family: 'Black Han Sans', google: 'Black+Han+Sans', feel: '아주 굵고 힘찬 제목체 — 운동·게임·포스터'},
  {key: 'gowundodum', family: 'Gowun Dodum', google: 'Gowun+Dodum', feel: '부드럽고 가는 고딕 — 차분한 본문·건강·명상'},
  {key: 'gowunbatang', family: 'Gowun Batang', google: 'Gowun+Batang:wght@400;700', feel: '맑고 단정한 명조 — 책·글·감성적인 앱'},
  {key: 'myeongjo', family: 'Nanum Myeongjo', google: 'Nanum+Myeongjo:wght@400;800', feel: '또렷한 책 명조 — 독서·격식'},
  {key: 'songmyung', family: 'Song Myung', google: 'Song+Myung', feel: '옛 신문 같은 명조 제목체'},
  {key: 'plex', family: 'IBM Plex Sans KR', google: 'IBM+Plex+Sans+KR:wght@400;700', feel: '반듯하고 또렷한 고딕 — 숫자·표·업무'},
  {key: 'galmuri', family: 'Galmuri11', url: 'https://cdn.jsdelivr.net/npm/galmuri@2/dist/Galmuri11.woff2', feel: '옛 게임기 픽셀 글씨 — 레트로 게임(12px의 배수 크기가 또렷함)'},
];

const inRange = (range, code) => !range || range.split(',').some(part => {
  const [from, to = from] = part.replace(/^U\+/i, '').split('-').map(hex => parseInt(hex, 16));
  return code >= from && code <= to;
});

export function createMiniFonts({dir = process.env.HARU_MINI_FONTS || FONTS_DIR} = {}) {
  let faces = null;
  const all = () => {
    if (!faces) { try { faces = JSON.parse(readFileSync(join(dir, 'faces.json'), 'utf8')); } catch { return []; } } // 아직 안 받았으면 다음에 다시 봄
    return faces;
  };
  const used = html => { const have = new Set(all().map(face => face.family)); return FONTS.filter(font => have.has(font.family) && html.includes(font.family)); };
  const face = (item, src) => `@font-face{font-family:'${item.family}';font-weight:${item.weight};font-display:swap;src:url(${src}) format('woff2')${item.range ? `;unicode-range:${item.range}` : ''}}`;

  return {
    // 만드는 비서에게 알려 줄 목록 (받아 둔 것만)
    list() { const have = new Set(all().map(item => item.family)); return FONTS.filter(font => have.has(font.family)); },
    // 틀에 넣을 @font-face: 앱 코드에 이름이 나온 글씨체만. origin: 폰이 연 하루 주소
    css(html, origin) {
      const names = new Set(used(html).map(font => font.family));
      return names.size ? `<style>${all().filter(item => names.has(item.family)).map(item => face(item, `${origin}${FONT_PATH}?f=${item.file}`)).join('')}</style>` : '';
    },
    // 미니서버에서 열어 볼 때(mini-try.mjs, 인터넷도 하루도 없음): 필요한 글자 묶음을 통째로 넣음
    async inline(html) {
      const names = new Set(used(html).map(font => font.family));
      if (!names.size) return '';
      const codes = [...new Set([...html, ...'시험0123456789'].map(ch => ch.codePointAt(0)))];
      const need = all().filter(item => names.has(item.family) && codes.some(code => inRange(item.range, code)));
      const parts = await Promise.all(need.map(async item => face(item, `data:font/woff2;base64,${(await readFile(join(dir, item.file))).toString('base64')}`)));
      return `<style>${parts.join('')}</style>`;
    },
    async serve({url, res}) {
      const file = url.searchParams.get('f') || '';
      if (!/^[a-z]+-\d{3}-\d{1,3}\.woff2$/.test(file) || !all().some(item => item.file === file)) throw new ApiError(404, '글씨체를 찾지 못했어요.');
      const data = await readFile(join(dir, file));
      res.writeHead(200, {'Content-Type': 'font/woff2', 'Content-Length': data.length, 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'cross-origin'});
      res.end(data);
    },
  };
}
