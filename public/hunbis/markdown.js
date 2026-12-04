// 훈비스 답 글을 화면용 HTML로 바꿉니다 (굵게, `코드`, 링크, 목록, 제목, 코드 묶음, 줄바꿈).
// 먼저 모든 글자를 HTML로 해석되지 않게 바꾼 뒤(escape) 정해진 모양만 태그로 만듭니다.
// 링크는 http·https만, 새 창으로 엽니다. 그 밖의 HTML은 글자 그대로 보입니다.

const ESCAPES = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
export const escapeHtml = text => String(text).replace(/[&<>"']/g, ch => ESCAPES[ch]);

const anchor = (href, label) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;

function inline(text) {
  const keep = []; // 코드·링크는 다른 규칙이 건드리지 않게 잠시 빼 둡니다
  const hold = html => `\u0000${keep.push(html) - 1}\u0000`;
  let html = escapeHtml(text);
  html = html.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${code}</code>`));
  html = html.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, href) => hold(anchor(href, label)));
  html = html.replace(/(^|[\s(（])(https?:\/\/[^\s<)）]+[^\s<)）.,!?;:。])/g, (_, before, href) => before + hold(anchor(href, href)));
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  return html.replace(/\u0000(\d+)\u0000/g, (_, index) => keep[Number(index)]);
}

export function renderMarkdown(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let paragraph = [];
  let list = null; // {tag, items}
  const flushParagraph = () => {
    if (paragraph.length) out.push(`<p>${paragraph.map(inline).join('<br>')}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map(item => `<li>${inline(item)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { // 코드 묶음
      flushParagraph(); flushList();
      const code = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.+)$/.exec(line);
    const bullet = /^\s*[-*•]\s+(.+)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (!line.trim()) { flushParagraph(); flushList(); continue; }
    if (heading) { flushParagraph(); flushList(); out.push(`<p class="md-h">${inline(heading[1])}</p>`); continue; }
    if (bullet || numbered) {
      flushParagraph();
      const tag = bullet ? 'ul' : 'ol';
      if (list?.tag !== tag) { flushList(); list = {tag, items: []}; }
      list.items.push((bullet || numbered)[1]);
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushParagraph(); flushList();
  return out.join('');
}
