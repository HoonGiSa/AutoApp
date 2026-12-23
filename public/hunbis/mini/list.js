// 미니앱 목록 (하루 탭의 왼쪽 패널 › 미니앱). 만드는 것은 하루에게 말로 — 여기서는 여는 것과, 말을 입력칸에 채워 주는 것만.
import {loadStyle} from '/shell.js';

export const ASK_NEW = '미니앱 만들어 줘: ';
const EXAMPLES = ['아이 준비물을 요일마다 체크하는 앱 만들어 줘', '우리 집 가계부 앱 만들어 줘. 이번 달 합계가 보이게', '구구단 퀴즈 게임 만들어 줘'];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function miniListView({apps, max}, {onAsk}) {
  loadStyle('/hunbis/mini/mini.css');
  const root = el('div', 'explore');
  const head = el('div', 'explore-head');
  head.append(el('h2', '', '미니앱'), el('p', '', '하루에게 말하면 나한테 맞는 작은 앱을 만들어 드려요. 적은 내용은 하루도 함께 보고 고칠 수 있어요.'));
  root.append(head);
  if (apps.length) {
    const list = el('div', 'mini-list');
    for (const app of apps) {
      const card = el('a', `mini-card card hue-${app.hue}`);
      card.href = `/hunbis/mini/?${new URLSearchParams({app: app.id})}`;
      card.append(el('span', 'mini-emoji', app.emoji || [...app.name][0]), el('strong', '', app.name), el('span', '', app.busy ? '고치는 중이에요…' : app.about));
      list.append(card);
    }
    root.append(list);
  } else {
    const box = el('div', 'mini-empty card');
    const examples = el('div', 'mini-examples');
    for (const text of EXAMPLES) {
      const button = el('button', '', text);
      button.type = 'button';
      button.addEventListener('click', () => onAsk(text));
      examples.append(button);
    }
    box.append(el('p', '', '아직 만든 앱이 없어요. 이렇게 말해 보세요.'), examples);
    root.append(box);
  }
  if (apps.length < max) {
    const add = el('button', 'primary-button', '새 미니앱 부탁하기');
    add.type = 'button';
    add.addEventListener('click', () => onAsk(ASK_NEW));
    root.append(add);
  }
  return root;
}
