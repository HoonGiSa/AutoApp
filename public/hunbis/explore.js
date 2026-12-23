// 둘러보기: 하루가 해 줄 수 있는 업무를 카드로 보여 줌 (대화 화면 자리에 대신 뜸).
// 목록·준비 상태는 서버가 줌(/api/hunbis/explore, core/hunbis/explore.mjs) — 여기서는 그리기만.
// 카드를 누르면 펼쳐져 설명·예시·준비할 것이 보이고, 예시를 누르면 하루 비서 대화 입력칸에 채워지고, '시작하기'는 하루에게 대신 말을 보냄.

// '시작하기'를 누르면 대신 보내는 말 (서버 core/hunbis/explore.mjs startText와 같은 글 — 테스트가 검사)
export const startText = name => `둘러보기에서 '${name}'을(를) 골랐어요. 시작할 수 있게 도와주세요.`;

// 업무별 그림 (24×24 안쪽)
const ICONS = {
  notice: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  briefing: '<path d="M5 4h14v16H5z"/><path d="M8.5 9h7M8.5 13h7M8.5 17h4"/>',
  watch: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12"/><circle cx="12" cy="12" r="2.8"/>',
  mail: '<path d="M3 6h18v12H3z"/><path d="m3 7 9 6.5L21 7"/>',
  docs: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>',
  mini: '<rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="2"/><path d="M16.75 13.5v6.5M13.5 16.75H20"/>',
  shop: '<path d="M4 5h2l2 10h9.5l2-7H7"/><circle cx="9.5" cy="19" r="1.4"/><circle cx="16.5" cy="19" r="1.4"/>',
  calendar: '<path d="M4 6h16v14H4z"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  transit: '<path d="M6 4h12a1 1 0 0 1 1 1v11H5V5a1 1 0 0 1 1-1"/><path d="M5 11h14M8 20l1.2-4M16 20l-1.2-4"/><path d="M8.5 13.8h.01M15.5 13.8h.01"/>',
  weather: '<circle cx="8" cy="8" r="3"/><path d="M8 2.5v1M2.5 8h1M4 4l.8.8"/><path d="M8.5 19h8a3.5 3.5 0 0 0 .4-7 4.7 4.7 0 0 0-9-.6A3.8 3.8 0 0 0 8.5 19"/>',
};
const icon = id => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[id] || ''}</svg>`;
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const stateOf = service => (!service.allowed ? {text: '권한 필요', kind: 'off'} : service.ready ? {text: '바로 쓸 수 있어요', kind: 'ready'} : {text: '준비 필요', kind: 'todo'});

// services: 서버가 준 목록. onExample(글) = 예시를 누름, onStart(업무) = 시작하기를 누름 → 화면 요소
export function exploreView(services, {onExample, onStart}) {
  const root = el('div', 'explore');
  const head = el('div', 'explore-head');
  head.append(el('h2', '', '하루가 도와드릴 수 있는 일'), el('p', '', '궁금한 일을 눌러 보세요. 예시를 누르면 그 말로 바로 시작할 수 있어요.'));
  root.append(head);

  for (const service of services) {
    const card = el('details', `explore-card card hue-${service.hue}`);
    const summary = el('summary', 'explore-summary');
    const mark = el('span', 'explore-icon');
    mark.innerHTML = icon(service.id);
    const text = el('span', 'explore-text');
    const status = stateOf(service);
    const top = el('span', 'explore-top');
    top.append(el('strong', '', service.name), el('span', `explore-state ${status.kind}`, status.text));
    text.append(top, el('span', 'explore-line', service.line));
    summary.append(mark, text);
    card.append(summary);

    const body = el('div', 'explore-body');
    body.append(el('p', 'explore-about', service.about));

    if (service.blocked) body.append(el('p', 'explore-blocked', service.blocked));
    if (service.allowed && service.checks.length) {
      const list = el('ul', 'explore-checks');
      for (const check of service.checks) {
        const row = el('li', `explore-check${check.ok ? ' ok' : ''}`);
        const dot = el('span', 'explore-dot');
        if (check.ok) dot.innerHTML = CHECK;
        const label = el('span', 'explore-check-text');
        label.append(el('strong', '', `${check.label}${check.ok ? '' : check.required ? ' · 꼭 필요' : ' · 있으면 좋아요'}`));
        if (!check.ok) label.append(el('span', '', check.how));
        row.append(dot, label);
        if (!check.ok && check.link) {
          const go = el('a', 'pill-button small', '열기');
          go.href = check.link;
          row.append(go);
        }
        list.append(row);
      }
      body.append(list);
    }

    if (service.allowed) {
      const examples = el('div', 'explore-examples');
      for (const example of service.examples) {
        const chip = el('button', 'explore-example', `“${example}”`);
        chip.type = 'button';
        chip.addEventListener('click', () => onExample(example));
        examples.append(chip);
      }
      const start = el('button', 'primary-button explore-start', service.ready ? '하루와 시작하기' : '준비부터 도와줘');
      start.type = 'button';
      start.addEventListener('click', () => onStart(service));
      body.append(examples, start);
    }
    card.append(body);
    // 하나를 펼치면 다른 카드는 접음
    card.addEventListener('toggle', () => { if (card.open) for (const other of root.querySelectorAll('details[open]')) if (other !== card) other.open = false; });
    root.append(card);
  }
  return root;
}
