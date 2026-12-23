// 하루 답 글을 화면용 HTML로 바꿉니다 (굵게, `코드`, 링크, 목록, 제목, 표, 가로줄, 코드 묶음, 줄바꿈).
// 먼저 모든 글자를 HTML로 해석되지 않게 바꾼 뒤(escape) 정해진 모양만 태그로 만듭니다.
// 링크는 http·https만, 새 창으로 엽니다. 그 밖의 HTML은 글자 그대로 보입니다.

const ESCAPES = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
export const escapeHtml = text => String(text).replace(/[&<>"']/g, ch => ESCAPES[ch]);

// 하루가 '[네이버 로그인]'이라고 적으면 로그인 화면을 여는 단추로 보입니다 (누르면 hunbis.js가 시트를 엶. 사이트 목록은 core/hunbis/browser-view.mjs SITES와 같게)
const LOGIN_SITES = {네이버: 'naver'};
const LOGIN_MARK = new RegExp(`\\[(${Object.keys(LOGIN_SITES).join('|')}) 로그인\\]`, 'g');
// '[로그인 화면 열기]': 하루가 일하다 로그인 화면을 만났을 때(어느 사이트든) — 브라우저가 지금 보고 있는 화면을 그대로 엶
const LOGIN_NOW = '[로그인 화면 열기]';
// '[승인 요청]': 결제·예약 확정처럼 마지막 단추 앞에서 멈춘 일 — 승인·거절 단추로 보임 (누르면 hunbis.js가 서버에 기록, core/hunbis/work.mjs APPROVE_MARK와 같게)
const APPROVE_NOW = '[승인 요청]';
const APPROVE_HTML = '<span class="approve-card"><button type="button" class="approve-yes">승인</button><button type="button" class="approve-no">거절</button></span>';
// '[미니앱 열기: <id>]': 하루가 만든 미니앱을 여는 단추 (서버 core/hunbis/mini.mjs openMark와 같게)
const MINI_MARK = /\[미니앱 열기: ([\w-]{10,40})\]/g;
const anchor = (href, label) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;

function inline(text) {
  const keep = []; // 코드·링크는 다른 규칙이 건드리지 않게 잠시 빼 둡니다
  const hold = html => `\u0000${keep.push(html) - 1}\u0000`;
  let html = escapeHtml(text);
  html = html.replace(/`([^`\n]+)`/g, (_, code) => hold(`<code>${code}</code>`));
  html = html.replace(LOGIN_MARK, (_, name) => hold(`<button type="button" class="site-login" data-site="${LOGIN_SITES[name]}">${name} 로그인 화면 열기</button>`));
  html = html.split(LOGIN_NOW).join(hold('<button type="button" class="site-login" data-site="">로그인 화면 열기</button>'));
  html = html.replace(MINI_MARK, (_, id) => hold(`<a class="mini-open" href="/hunbis/mini/?app=${id}">미니앱 열기</a>`));
  html = html.split(APPROVE_NOW).join(hold(APPROVE_HTML));
  html = html.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, href) => hold(anchor(href, label)));
  html = html.replace(/(^|[\s(（])(https?:\/\/[^\s<)）]+[^\s<)）.,!?;:。])/g, (_, before, href) => before + hold(anchor(href, href)));
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  return html.replace(/\u0000(\d+)\u0000/g, (_, index) => keep[Number(index)]);
}

// 표: '| 가 | 나 |' 줄 바로 아래에 '|---|---|' 줄이 오면 표. 칸 안의 \| 는 글자 |, 정렬(:--- ---: :---:)도 읽음
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const cellsOf = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
const isTableStart = (line, next) => line.includes('|') && next !== undefined && next.includes('-') && next.includes('|') && DIVIDER.test(next)
  && cellsOf(line).length === cellsOf(next).length;

function tableHtml(head, aligns, rows) {
  const cell = (tag, text, i) => `<${tag}${aligns[i] ? ` class="md-${aligns[i]}"` : ''}>${inline(text ?? '')}</${tag}>`;
  const headRow = `<tr>${head.map((text, i) => cell('th', text, i)).join('')}</tr>`;
  const bodyRows = rows.map(row => `<tr>${head.map((_, i) => cell('td', row[i], i)).join('')}</tr>`).join('');
  return `<div class="md-table"><table><thead>${headRow}</thead><tbody>${bodyRows}</tbody></table></div>`;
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
    if (isTableStart(line, lines[i + 1])) {
      flushParagraph(); flushList();
      const head = cellsOf(line);
      const aligns = cellsOf(lines[i + 1]).map(mark => (/^:-+:$/.test(mark) ? 'center' : /-:$/.test(mark) ? 'right' : ''));
      const rows = [];
      i += 1;
      while (i + 1 < lines.length && lines[i + 1].trim() && lines[i + 1].includes('|')) rows.push(cellsOf(lines[++i]));
      out.push(tableHtml(head, aligns, rows));
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flushParagraph(); flushList(); out.push('<hr>'); continue; } // 가로줄 --- *** ___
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
