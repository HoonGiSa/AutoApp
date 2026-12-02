// 날씨·계절 효과: 비·눈·맑은 낮 햇살·바람·벚꽃·단풍.
// theme.js가 <html>에 붙인 data-fx / data-season / data-windy를 보고, 카드 뒤 바탕에 효과 층을 그립니다.
// 모양과 움직임은 style.css의 "날씨·계절 효과", 색은 --fx-* 변수입니다.
// 입자 수는 배터리를 생각해 적게 두고, 아이폰 '동작 줄이기'가 켜져 있으면 CSS가 효과를 숨깁니다.

const COUNTS = {rain: 46, snow: 34, blossom: 20, leaves: 16, wind: 6};
const random = (min, max) => min + Math.random() * (max - min);

let layer = null;

function particle(className, vars, inner = false) {
  const element = document.createElement('span');
  element.className = className;
  for (const [name, value] of Object.entries(vars)) element.style.setProperty(name, value);
  if (inner) element.append(document.createElement('i')); // 흔들림·회전은 안쪽 요소가 맡습니다.
  return element;
}

// 시작 시점을 음수 지연으로 흩어서, 처음부터 화면 곳곳에 입자가 보이게 합니다.
const spread = duration => `${-random(0, duration).toFixed(2)}s`;

const MAKERS = {
  rain: () => {
    const dur = random(0.55, 0.95);
    return particle('fx-drop', {'--x': `${random(-10, 110).toFixed(1)}vw`, '--size': `${random(16, 28).toFixed(0)}px`, '--dur': `${dur.toFixed(2)}s`, '--delay': spread(dur)});
  },
  snow: () => {
    const dur = random(7, 13);
    return particle('fx-flake', {'--x': `${random(-5, 105).toFixed(1)}vw`, '--size': `${random(3, 7).toFixed(1)}px`, '--dur': `${dur.toFixed(1)}s`, '--delay': spread(dur), '--sway': `${random(12, 36).toFixed(0)}px`, '--sway-dur': `${random(2.5, 4.5).toFixed(1)}s`}, true);
  },
  blossom: () => {
    const dur = random(9, 15);
    return particle('fx-petal', {'--x': `${random(-20, 100).toFixed(1)}vw`, '--size': `${random(10, 16).toFixed(1)}px`, '--dur': `${dur.toFixed(1)}s`, '--delay': spread(dur), '--spin-dur': `${random(2.5, 5).toFixed(1)}s`}, true);
  },
  leaves: () => {
    const dur = random(10, 16);
    const tone = ['a', 'b', 'c'][Math.floor(Math.random() * 3)];
    return particle(`fx-leaf leaf-${tone}`, {'--x': `${random(-20, 100).toFixed(1)}vw`, '--size': `${random(11, 17).toFixed(1)}px`, '--dur': `${dur.toFixed(1)}s`, '--delay': spread(dur), '--spin-dur': `${random(3, 6).toFixed(1)}s`}, true);
  },
  wind: () => {
    const dur = random(2.6, 4.2);
    return particle('fx-wind', {'--y': `${random(8, 92).toFixed(1)}vh`, '--size': `${random(18, 34).toFixed(0)}vw`, '--dur': `${dur.toFixed(1)}s`, '--delay': `${random(0, 4).toFixed(1)}s`});
  },
};

function render() {
  const root = document.documentElement;
  const fx = root.dataset.fx || '';
  const season = root.dataset.season || '';
  const windy = root.dataset.windy === '1';
  const key = `${fx}|${season}|${windy}`;
  if (layer?.dataset.key === key) return;

  if (!fx && !season && !windy) {
    layer?.remove();
    layer = null;
    return;
  }
  if (!layer) {
    layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    document.body.prepend(layer);
  }
  layer.className = 'fx-layer' + (windy ? ' windy' : '');
  layer.dataset.key = key;

  const pieces = [];
  if (fx === 'sun') {
    const sun = document.createElement('div');
    sun.className = 'fx-sun';
    sun.append(document.createElement('div'));
    pieces.push(sun);
  }
  for (const kind of [fx === 'sun' ? '' : fx, season, windy ? 'wind' : ''].filter(Boolean)) {
    for (let i = 0; i < COUNTS[kind]; i++) pieces.push(MAKERS[kind]());
  }
  layer.replaceChildren(...pieces);
}

// theme.js가 표시를 바꿀 때마다 (날씨를 새로 받거나 시간대가 바뀔 때) 다시 그립니다.
new MutationObserver(render).observe(document.documentElement, {attributes: true, attributeFilter: ['data-fx', 'data-season', 'data-windy']});
render();
