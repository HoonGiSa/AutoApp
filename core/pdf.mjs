import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {htmlFromMarkdown} from './office.mjs';

// PDF 만들기: 마크다운 → 인쇄용 HTML(core/office.mjs htmlFromMarkdown) → 미니서버의 엣지(또는 크롬)를 화면 없이 띄워 'PDF로 인쇄'.
// PDF는 한글 글꼴을 파일 안에 넣어야 해서 직접 만들기보다 브라우저의 인쇄 기능을 씀(윈도우에 늘 있는 엣지, 외부 패키지 아님).
// 브라우저는 일할 때마다 임시 프로필로 띄우고 끝나면 지움. HTML은 글자만 들어가고 보안 정책으로 밖의 주소를 못 부름.
// 브라우저 위치: HARU_PDF_BROWSER, 없으면 엣지·크롬 기본 설치 위치. 못 찾으면 PDF는 못 만듦(available false).

const CANDIDATES = [
  ['ProgramFiles(x86)', 'Microsoft/Edge/Application/msedge.exe'],
  ['ProgramFiles', 'Microsoft/Edge/Application/msedge.exe'],
  ['ProgramFiles', 'Google/Chrome/Application/chrome.exe'],
  ['ProgramFiles(x86)', 'Google/Chrome/Application/chrome.exe'],
];
const PRINT_TIMEOUT_MS = 40 * 1000;
const PDF_MAX = 20 * 1024 * 1024;

export function findBrowser(env = process.env) {
  if (env.HARU_PDF_BROWSER) return existsSync(env.HARU_PDF_BROWSER) ? env.HARU_PDF_BROWSER : null;
  return CANDIDATES.map(([root, path]) => env[root] && join(env[root], path)).find(path => path && existsSync(path)) || null;
}

export function createPdfMaker({env = process.env, browser = findBrowser(env), spawnImpl = spawn, timeoutMs = PRINT_TIMEOUT_MS} = {}) {
  // 한 번에 하나씩 (브라우저를 여러 개 띄우지 않게)
  let queue = Promise.resolve();

  async function print(html) {
    const dir = await mkdtemp(join(tmpdir(), 'haru-pdf-'));
    try {
      const page = join(dir, 'page.html');
      const out = join(dir, 'out.pdf');
      await writeFile(page, html, 'utf8');
      await new Promise((resolve, reject) => {
        const child = spawnImpl(browser, [
          '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
          `--user-data-dir=${join(dir, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${out}`, pathToFileURL(page).href,
        ], {stdio: 'ignore', windowsHide: true});
        const timer = setTimeout(() => { child.kill(); reject(new Error('PDF 인쇄가 너무 오래 걸려요.')); }, timeoutMs);
        child.on('error', error => { clearTimeout(timer); reject(error); });
        child.on('close', () => { clearTimeout(timer); resolve(); });
      });
      const data = await readFile(out);
      if (data.subarray(0, 5).toString() !== '%PDF-' || data.length > PDF_MAX) throw new Error('PDF가 만들어지지 않았어요.');
      return data;
    } finally {
      await rm(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 300}).catch(() => {});
    }
  }

  // 마크다운 → PDF(Buffer). 브라우저가 없거나 실패하면 던짐
  function fromMarkdown(markdown, title = '') {
    if (!browser) return Promise.reject(new Error('PDF를 만들 브라우저를 찾지 못했어요.'));
    const work = queue.then(() => print(htmlFromMarkdown(markdown, title)));
    queue = work.catch(() => {});
    return work;
  }

  return {available: Boolean(browser), fromMarkdown};
}
