// 나의 하루: 하루에 연결된 AI의 사용량 한도를 막대로 보여 줌 (둘러보기처럼 대화 화면 자리에 대신 뜸).
// 값은 서버가 줌(/api/hunbis/usage, core/hunbis/usage.mjs) — 여기서는 그리기만.

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const KST = 'Asia/Seoul';
const dayOf = ms => new Intl.DateTimeFormat('sv-SE', {timeZone: KST}).format(ms);
// 다시 채워지는 때: 오늘·내일이면 그렇게, 아니면 날짜로
export function resetText(at, now = Date.now()) {
  if (!at) return '';
  if (at <= now) return '곧 다시 채워져요';
  const time = new Intl.DateTimeFormat('ko-KR', {timeZone: KST, hour: 'numeric', minute: '2-digit'}).format(at);
  const day = dayOf(at) === dayOf(now) ? '오늘' : dayOf(at) === dayOf(now + 86400000) ? '내일'
    : new Intl.DateTimeFormat('ko-KR', {timeZone: KST, month: 'long', day: 'numeric', weekday: 'short'}).format(at);
  return `${day} ${time}에 다시 채워져요`;
}
export const levelOf = used => (used >= 90 ? 'high' : used >= 70 ? 'mid' : 'low');

export function usageView({ais, updatedAt}) {
  const root = el('div', 'explore');
  const head = el('div', 'explore-head');
  head.append(el('h2', '', '나의 하루'), el('p', '', '하루에 연결된 AI를 얼마나 썼는지 보여 드려요. 하루를 함께 쓰는 가족이 같이 쓰는 한도예요.'));
  root.append(head);
  for (const ai of ais) {
    const card = el('section', 'usage-card card');
    const top = el('div', 'usage-top');
    top.append(el('strong', '', ai.name), ...(ai.plan ? [el('span', 'explore-state', ai.plan)] : []));
    card.append(top, el('p', 'usage-role', ai.role));
    if (ai.error) card.append(el('p', 'explore-blocked', ai.error));
    for (const limit of ai.windows) {
      const row = el('div', 'usage-row');
      const label = el('div', 'usage-label');
      label.append(el('span', '', limit.label), el('strong', '', `${100 - limit.used}% 남음`));
      const bar = el('div', `usage-bar ${levelOf(limit.used)}`);
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', `${ai.name} ${limit.label} 사용량`);
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(limit.used));
      const fill = el('span', 'usage-fill');
      fill.style.width = `${limit.used}%`;
      bar.append(fill);
      row.append(label, bar, el('p', 'usage-note', [`${limit.used}% 썼어요`, resetText(limit.resetAt)].filter(Boolean).join(' · ')));
      card.append(row);
    }
    root.append(card);
  }
  const time = new Intl.DateTimeFormat('ko-KR', {timeZone: KST, hour: 'numeric', minute: '2-digit'}).format(updatedAt);
  root.append(el('p', 'usage-updated', `${time} 기준이에요.`));
  return root;
}
