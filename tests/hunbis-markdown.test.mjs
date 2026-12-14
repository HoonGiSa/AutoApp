import test from 'node:test';
import assert from 'node:assert/strict';
import {renderMarkdown} from '../public/hunbis/markdown.js';

// 하루 답 글 꾸미기: 정해진 모양만 태그로, 그 밖의 HTML은 글자 그대로

test('bold, code, links, lists and headings become simple HTML', () => {
  assert.equal(renderMarkdown('**서울** 맑음\n`8°C`'), '<p><strong>서울</strong> 맑음<br><code>8°C</code></p>');
  assert.equal(renderMarkdown('[출처: 연합뉴스](https://www.yna.co.kr/view/A?x=1&y=2)'),
    '<p><a href="https://www.yna.co.kr/view/A?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">출처: 연합뉴스</a></p>');
  assert.equal(renderMarkdown('보기: https://example.com/a.'), '<p>보기: <a href="https://example.com/a" target="_blank" rel="noopener noreferrer">https://example.com/a</a>.</p>');
  assert.equal(renderMarkdown('## 오늘\n- 하나\n- 둘\n\n1. 첫째'), '<p class="md-h">오늘</p><ul><li>하나</li><li>둘</li></ul><ol><li>첫째</li></ol>');
  assert.equal(renderMarkdown('```\n<b>x</b>\n```'), '<pre><code>&lt;b&gt;x&lt;/b&gt;</code></pre>');
});

test('HTML and unsafe links stay as plain text', () => {
  const html = renderMarkdown('<img src=x onerror=alert(1)> [눌러](javascript:alert(1)) [x](https://a.com/"onmouseover="y)');
  assert.ok(!/<img|<script|href="javascript/i.test(html), html);
  assert.ok(!html.includes('"onmouseover'), '따옴표로 속성을 끊을 수 없음');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /\[눌러\]\(javascript:alert\(1\)\)/);
});

test('tables and rules are drawn, and cells stay safe', () => {
  const html = renderMarkdown('표:\n\n| 요건 | 내용 |\n|---|:---:|\n| **근거** | a \\| b |\n| <b>x</b> |\n\n끝');
  assert.equal(html, '<p>표:</p><div class="md-table"><table><thead><tr><th>요건</th><th class="md-center">내용</th></tr></thead><tbody>'
    + '<tr><td><strong>근거</strong></td><td class="md-center">a | b</td></tr><tr><td>&lt;b&gt;x&lt;/b&gt;</td><td class="md-center"></td></tr></tbody></table></div><p>끝</p>');
  assert.equal(renderMarkdown('가\n\n---\n\n나'), '<p>가</p><hr><p>나</p>');
  // 표가 아닌 것은 그대로: 구분 줄이 없거나 칸 수가 다름, 목록의 - 는 목록
  assert.equal(renderMarkdown('a | b\nc | d'), '<p>a | b<br>c | d</p>');
  assert.equal(renderMarkdown('| a | b |\n|---|'), '<p>| a | b |<br>|---|</p>');
  assert.equal(renderMarkdown('- 하나\n- 둘'), '<ul><li>하나</li><li>둘</li></ul>');
});

test('a site login mark becomes a button, and nothing else in brackets does', () => {
  const html = renderMarkdown('네이버 로그인이 필요해요.\n[네이버 로그인]\n[은행 로그인] `[네이버 로그인]`');
  assert.equal(html.match(/<button/g).length, 1);
  assert.ok(html.includes('<button type="button" class="site-login" data-site="naver">네이버 로그인 화면 열기</button>'));
  assert.ok(html.includes('[은행 로그인]'), '모르는 사이트는 글자 그대로');
  assert.ok(html.includes('<code>[네이버 로그인]</code>'));
  assert.ok(renderMarkdown('쿠팡 로그인이 필요해요.\n\n[로그인 화면 열기]').includes('<button type="button" class="site-login" data-site="">로그인 화면 열기</button>'), '어느 사이트든 지금 화면 열기');
});

test('[승인 요청]은 승인·거절 단추로 보이고, 표시 글자는 화면과 서버가 같음', async () => {
  const {APPROVE_MARK} = await import('../core/hunbis/work.mjs');
  const html = renderMarkdown(`볼펜 1개 1,000원이에요. 이대로 진행할까요?\n\n${APPROVE_MARK}`);
  assert.ok(html.includes('<button type="button" class="approve-yes">승인</button>'));
  assert.ok(html.includes('<button type="button" class="approve-no">거절</button>'));
  assert.ok(!html.includes(APPROVE_MARK), '표시 글자는 화면에 안 보임');
});
