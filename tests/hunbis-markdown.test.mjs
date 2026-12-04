import test from 'node:test';
import assert from 'node:assert/strict';
import {renderMarkdown} from '../public/hunbis/markdown.js';

// 훈비스 답 글 꾸미기: 정해진 모양만 태그로, 그 밖의 HTML은 글자 그대로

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
