// 미니앱의 그래프(haru.chart): 앱은 숫자만 넘기고 그리기는 여기서 (만드는 비서가 매번 짜면 눈금·비율이 틀릴 수 있어서).
// 이 함수의 글이 그대로 틀에 들어가 폰에서 돎(mini-frame.mjs) → 바깥 것을 쓰지 않고 이 안에서 끝나야 함. 외부 패키지 없음.
// 모양: 막대는 24px까지 얇게·끝만 둥글게, 선 2px, 칸 사이는 비움, 눈금은 옅게, 글자는 앱의 글자색. 여러 가지를 그릴 때의 색 순서는 색약에서도 이웃한 것이 구별되게
// 검증한 것(바꾸려면 다시 검증할 것), 한 가지만 그릴 때는 앱의 대표색(--main).
export function chartKit() {
  const COLORS = {
    light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
    dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
  };
  const PARTS_MAX = 7; // 도넛 조각: 넘으면 작은 것부터 '그 밖'으로
  const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
  const trim = value => String(Math.round(value * 10) / 10);
  // 눈금·막대 끝에 쓰는 짧은 수: 12만, 3.5억 (단위는 뺌)
  const short = value => {
    const size = Math.abs(value);
    if (size >= 1e8) return `${trim(value / 1e8)}억`;
    if (size >= 1e4) return `${trim(value / 1e4)}만`;
    return Math.round(value * 10) / 10 === Math.round(value) ? Math.round(value).toLocaleString('ko-KR') : trim(value);
  };
  // 눌렀을 때 보이는 정확한 값
  const full = (value, unit = '') => {
    if (value === null) return '기록 없음';
    if (unit === '분' && Math.abs(value) >= 60) { const all = Math.round(Math.abs(value)); return `${value < 0 ? '-' : ''}${Math.floor(all / 60)}시간${all % 60 ? ` ${all % 60}분` : ''}`; }
    return `${(Math.round(value * 100) / 100).toLocaleString('ko-KR')}${unit}`;
  };
  // 0부터(음수가 있으면 음수까지) 깔끔한 눈금 3~5개
  const ticksOf = (low, high, count = 4, whole = false) => { // whole: 값이 모두 정수(횟수 등)면 눈금도 정수로
    if (high === low) { if (high === 0) high = 1; else if (high > 0) low = Math.min(0, low); else high = 0; }
    const raw = Math.max((high - low) / count, whole ? 1 : 0);
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(n => n * power).find(n => n >= raw * 0.999 && (!whole || Number.isInteger(n)));
    const from = Math.floor(low / step + 1e-9);
    const to = Math.ceil(high / step - 1e-9);
    return Array.from({length: to - from + 1}, (_, i) => Number(((from + i) * step).toPrecision(12)));
  };
  // {data:[{label,value}]} 또는 {labels, series:[{name, values, color}]} → 한 모양으로
  const normal = options => {
    if (Array.isArray(options.series)) {
      const labels = (options.labels || []).map(String);
      return {labels, series: options.series.slice(0, 8).map(one => ({name: String(one.name ?? ''), color: one.color, values: labels.map((_, i) => num(one.values?.[i]))}))};
    }
    const data = (Array.isArray(options.data) ? options.data : []).filter(Boolean);
    return {labels: data.map(item => String(item.label ?? '')), series: [{name: '', color: options.color, values: data.map(item => num(item.value))}], colors: data.map(item => item.color)};
  };
  const partsOf = options => {
    const all = (Array.isArray(options.data) ? options.data : []).map((item, i) => ({label: String(item?.label ?? ''), value: Math.max(0, num(item?.value) ?? 0), color: item?.color, order: i})).filter(item => item.value > 0);
    if (all.length <= PARTS_MAX) return all;
    const big = [...all].sort((a, b) => b.value - a.value).slice(0, PARTS_MAX - 1);
    const rest = all.filter(item => !big.includes(item));
    return [...all.filter(item => big.includes(item)), {label: '그 밖', value: rest.reduce((sum, item) => sum + item.value, 0), order: PARTS_MAX - 1, rest: true}];
  };
  // 합이 정확히 100이 되는 비율
  const shares = values => {
    const total = values.reduce((a, b) => a + b, 0);
    if (!total) return values.map(() => 0);
    const exact = values.map(value => value / total * 100);
    const out = exact.map(Math.floor);
    exact.map((value, i) => [value - out[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - out.reduce((a, b) => a + b, 0)).forEach(([, i]) => { out[i] += 1; });
    return out;
  };

  function mount(box, options) {
    const NS = 'http://www.w3.org/2000/svg';
    const node = (tag, attrs = {}, ...kids) => { const el = document.createElementNS(NS, tag); for (const [key, value] of Object.entries(attrs)) if (value !== undefined) el.setAttribute(key, value); el.append(...kids); return el; };
    const html = (tag, style, ...kids) => { const el = document.createElement(tag); el.style.cssText = style; el.append(...kids); return el; };
    const text = (x, y, words, attrs = {}) => node('text', {x, y, 'font-size': 12, fill: 'currentColor', 'fill-opacity': .68, ...attrs}, String(words));
    const type = options.type || 'bar';
    const unit = String(options.unit || '');
    const width = Math.max(160, Math.floor(box.clientWidth || 320));
    // 실제로 깔린 바탕의 밝기로 색 단계를 고름 (앱이 한쪽 테마로만 만들어졌을 수 있음)
    let dark = document.documentElement.dataset.theme === 'dark';
    for (let at = box; at; at = at.parentElement) {
      const [r, g, b, a = 1] = (getComputedStyle(at).backgroundColor.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number);
      if (a > .5) { dark = r * .299 + g * .587 + b * .114 < 140; break; }
    }
    const palette = COLORS[dark ? 'dark' : 'light'];
    const colorOf = (color, i, single) => color || (single ? 'var(--main)' : palette[i % palette.length]);
    const canvas = document.createElement('canvas').getContext('2d');
    canvas.font = `12px ${getComputedStyle(box).fontFamily}`;
    const wide = words => canvas.measureText(String(words)).width;

    const root = html('div', 'position:relative;width:100%;-webkit-user-select:none;user-select:none');
    const tip = html('div', 'position:absolute;z-index:2;top:0;left:0;padding:7px 10px;border-radius:10px;background:var(--text);color:var(--card);font-size:13px;line-height:1.4;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .12s');
    let hide = 0;
    // 눌렀을 때: 위에 뜨는 값. rows [[색, 이름, 값]]
    const show = (x, title, rows) => {
      tip.replaceChildren(...(title ? [html('div', 'opacity:.75;font-size:12px', title)] : []), ...rows.map(([color, name, value]) => html('div', 'display:flex;align-items:center;gap:6px', ...(color ? [html('span', `width:10px;height:3px;border-radius:2px;background:${color}`)] : []), html('strong', '', value), ...(name ? [html('span', 'opacity:.75', name)] : []))));
      tip.style.left = `${Math.min(Math.max(x - tip.offsetWidth / 2, 0), Math.max(0, width - tip.offsetWidth))}px`;
      tip.style.opacity = 1;
      clearTimeout(hide);
      hide = setTimeout(() => { tip.style.opacity = 0; }, 2600);
    };
    const press = (el, fn) => { el.style.cursor = 'pointer'; el.addEventListener('click', fn); el.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') fn(event); }); return el; };
    const legend = items => html('div', 'display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:8px;font-size:13px', ...items.map(([color, name]) => html('span', 'display:inline-flex;align-items:center;gap:6px', html('span', `width:10px;height:10px;border-radius:3px;background:${color}`), name)));
    const empty = () => html('div', 'padding:28px 0;text-align:center;font-size:14px;opacity:.6', String(options.empty || '아직 기록이 없어요'));
    const svg = (w, h, says, ...kids) => node('svg', {width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': says, style: 'display:block;max-width:none;overflow:visible'}, ...kids);

    if (type === 'ring') {
      const value = num(options.value) ?? 0;
      const goal = num(options.goal ?? options.max) || 100;
      const side = Math.min(width, num(options.height) || 160);
      const r = side / 2 - 8;
      const round = 2 * Math.PI * r;
      const part = Math.min(Math.max(value / goal, 0), 1);
      const color = options.color || 'var(--main)';
      const middle = html('div', 'position:absolute;inset:0;display:grid;place-content:center;text-align:center', html('strong', `font-size:${Math.round(side / 5)}px;line-height:1.2`, `${Math.round(value / goal * 100)}%`), html('span', 'font-size:13px;opacity:.68', `${full(value, unit)} / ${full(goal, unit)}`));
      root.style.width = `${side}px`; root.style.margin = '0 auto';
      root.append(svg(side, side, `${full(goal, unit)} 가운데 ${full(value, unit)}`,
        node('circle', {cx: side / 2, cy: side / 2, r, fill: 'none', stroke: color, 'stroke-opacity': .16, 'stroke-width': 13}),
        node('circle', {cx: side / 2, cy: side / 2, r, fill: 'none', stroke: color, 'stroke-width': 13, 'stroke-linecap': 'round', 'stroke-dasharray': `${part * round} ${round}`, transform: `rotate(-90 ${side / 2} ${side / 2})`, visibility: part ? 'visible' : 'hidden'})), middle);
      return root;
    }

    if (type === 'donut') {
      const parts = partsOf(options);
      if (!parts.length) return empty();
      const total = parts.reduce((sum, item) => sum + item.value, 0);
      const share = shares(parts.map(item => item.value));
      const side = Math.min(width, num(options.height) || 180);
      const r = side / 2 - 14;
      const at = turn => [side / 2 + r * Math.sin(turn * 2 * Math.PI), side / 2 - r * Math.cos(turn * 2 * Math.PI)];
      const gap = parts.length > 1 ? 2 / (2 * Math.PI * r) : 0;
      let from = 0;
      const colors = parts.map(item => (item.rest ? 'var(--text-3)' : colorOf(item.color, item.order < palette.length ? item.order : 0)));
      const big = html('strong', 'font-size:18px;line-height:1.3', full(total, unit));
      const small = html('span', 'font-size:12px;opacity:.68', String(options.title || '모두'));
      const pick = i => { big.textContent = full(parts[i].value, unit); small.textContent = `${parts[i].label} ${share[i]}%`; arcs.forEach((arc, k) => { arc.style.opacity = k === i ? 1 : .35; }); clearTimeout(hide); hide = setTimeout(() => { big.textContent = full(total, unit); small.textContent = String(options.title || '모두'); arcs.forEach(arc => { arc.style.opacity = 1; }); }, 2600); };
      const arcs = parts.map((item, i) => {
        const size = item.value / total;
        const [a, b] = [from + gap / 2, Math.max(from + gap / 2 + .0005, from + size - gap / 2)];
        from += size;
        const [[x1, y1], [x2, y2]] = [at(a), at(b)];
        const path = parts.length === 1 ? node('circle', {cx: side / 2, cy: side / 2, r, fill: 'none', stroke: colors[i], 'stroke-width': 24}) : node('path', {d: `M${x1} ${y1}A${r} ${r} 0 ${b - a > .5 ? 1 : 0} 1 ${x2} ${y2}`, fill: 'none', stroke: colors[i], 'stroke-width': 24});
        return press(path, () => pick(i));
      });
      const ring = html('div', `position:relative;flex:none;width:${side}px;height:${side}px;margin:0 auto`, svg(side, side, parts.map((item, i) => `${item.label} ${full(item.value, unit)} ${share[i]}%`).join(', '), ...arcs), html('div', 'position:absolute;inset:0;display:grid;place-content:center;text-align:center;pointer-events:none', big, small));
      const list = html('div', 'margin-top:12px;font-size:14px', ...parts.map((item, i) => press(html('div', 'display:flex;align-items:center;gap:8px;padding:5px 0', html('span', `flex:none;width:10px;height:10px;border-radius:3px;background:${colors[i]}`), html('span', 'flex:1;min-width:0', item.label), html('span', 'opacity:.68', `${share[i]}%`), html('strong', 'min-width:72px;text-align:right', full(item.value, unit))), () => pick(i))));
      root.append(ring, list);
      return root;
    }

    if (type === 'heat') {
      const byDate = new Map((Array.isArray(options.data) ? options.data : []).map(item => [String(item?.date), num(item?.value) ?? 0]));
      const end = String(options.until || haru.today().date);
      const left = 20;
      const cell = Math.min(20, Math.max(11, Math.floor((width - left) / 16) - 3));
      const weeks = Math.min(num(options.weeks) || 53, Math.floor((width - left) / (cell + 3)));
      const start = haru.addDays(end, -(weeks - 1) * 7 - haru.weekday(end));
      const max = num(options.max) || Math.max(1, ...byDate.values());
      const color = options.color || 'var(--main)';
      const cells = [];
      let month = '';
      let done = 0;
      for (let i = 0; i <= haru.daysBetween(start, end); i += 1) {
        const date = haru.addDays(start, i);
        const value = byDate.get(date) || 0;
        const x = left + Math.floor(i / 7) * (cell + 3);
        if (value > 0) done += 1;
        if (i % 7 === 0 && date.slice(5, 7) !== month) { if (month || date.slice(8) <= '07') cells.push(text(x, 10, `${Number(date.slice(5, 7))}월`, {'font-size': 11})); month = date.slice(5, 7); }
        cells.push(press(node('rect', {x, y: 16 + (i % 7) * (cell + 3), width: cell, height: cell, rx: 3, fill: value > 0 ? color : 'currentColor', 'fill-opacity': value > 0 ? (.3 + .7 * Math.min(value / max, 1)).toFixed(2) : .08}), () => show(x + cell / 2, `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`, [[null, '', value > 0 ? (unit ? full(value, unit) : max === 1 ? '했어요' : full(value)) : '기록 없음']])));
      }
      for (const day of [1, 3, 5]) cells.push(text(0, 16 + day * (cell + 3) + cell - 2, '일월화수목금토'[day], {'font-size': 11}));
      root.append(svg(width, 16 + 7 * (cell + 3), `${weeks}주 가운데 ${done}일`, ...cells), tip);
      return root;
    }

    const {labels, series, colors = []} = normal(options);
    const values = series.flatMap(one => one.values).filter(value => value !== null);
    if (!labels.length || !values.length) return empty();
    const single = series.length === 1;
    const paint = series.map((one, i) => colorOf(one.color, i, single));
    const says = labels.map((label, i) => `${label} ${series.map(one => `${one.name ? `${one.name} ` : ''}${full(one.values[i], unit)}`).join(' ')}`).join(', ');
    const rowsAt = i => series.map((one, k) => [single ? null : paint[k], one.name, full(one.values[i], unit)]);

    // 가로 막대: 이름이 길거나 across: true
    if (type === 'bar' && single && (options.across ?? (labels.length <= 10 && Math.max(...labels.map(wide)) > (width - 40) / labels.length - 6)) && Math.min(...values) >= 0) {
      const max = num(options.max) || Math.max(...values, 1e-9);
      const names = Math.min(width * .36, Math.max(...labels.map(wide)) + 10);
      const tail = Math.max(...values.map(value => wide(short(value)))) + 12;
      const band = 34;
      const cutTo = label => { let words = label; while (wide(words) > names - 8 && words.length > 1) words = words.slice(0, -1); return words === label ? label : `${words.slice(0, -1)}…`; };
      root.append(svg(width, labels.length * band, says, ...labels.flatMap((label, i) => {
        const value = series[0].values[i];
        const long = value === null ? 0 : Math.max(value > 0 ? 3 : 0, (width - names - tail) * Math.min(value / max, 1));
        const y = i * band + (band - 18) / 2;
        const bar = node('path', {d: long ? `M${names} ${y}h${Math.max(0, long - 4)}q4 0 4 4v10q0 4 -4 4h-${Math.max(0, long - 4)}z` : '', fill: colors[i] || paint[0]});
        return [text(0, y + 13.5, cutTo(label), {'fill-opacity': .85, 'font-size': 13}), bar, text(names + long + 6, y + 13.5, value === null ? '-' : short(value), {'fill-opacity': .85, 'font-weight': 600}),
          press(node('rect', {x: 0, y: i * band, width, height: band, fill: 'transparent'}), () => show(names + long / 2, label, rowsAt(i)))];
      })), tip);
      return root;
    }

    const height = num(options.height) || 190;
    // 선은 값이 몰려 있으면(몸무게) 0부터 그리지 않음. 막대는 언제나 0부터
    const [least, most] = [Math.min(...values), Math.max(...values)];
    const tight = type === 'line' && least > 0 && options.zero !== true && (most - least) < most * .5;
    const goal = num(options.goal);
    const low = Math.min(tight ? least - (most - least || most * .1) * .15 : 0, least, goal ?? Infinity);
    const high = Math.max(num(options.max) ?? -Infinity, most, goal ?? -Infinity, tight ? least : 0);
    const ticks = ticksOf(low, high, 4, values.every(Number.isInteger));
    const [bottom, top] = [ticks[0], ticks.at(-1)];
    const left = Math.max(...ticks.map(tick => wide(short(tick)))) + 8;
    const [plotTop, plotBottom] = [14, height - 22];
    const y = value => plotBottom - (value - bottom) / (top - bottom) * (plotBottom - plotTop);
    const band = (width - left) / labels.length;
    const x = i => left + band * (i + .5);
    const every = Math.max(1, Math.ceil(Math.max(...labels.map(wide)) + 8) / band);
    const step = Math.ceil(every);
    const parts = [
      ...ticks.map(tick => node('line', {x1: left, x2: width, y1: y(tick), y2: y(tick), stroke: 'currentColor', 'stroke-opacity': tick === 0 ? .3 : .1, 'stroke-width': 1})),
      ...ticks.map(tick => text(left - 6, y(tick) + 4, short(tick), {'text-anchor': 'end', 'font-size': 11})),
      ...labels.flatMap((label, i) => ((labels.length - 1 - i) % step === 0 ? [text(Math.min(x(i), width - wide(label) / 2), height - 6, label, {'text-anchor': 'middle'})] : [])),
    ];
    if (goal !== null) parts.push(node('line', {x1: left, x2: width, y1: y(goal), y2: y(goal), stroke: 'currentColor', 'stroke-opacity': .55, 'stroke-width': 1.5}), text(width, y(goal) - 5, `목표 ${short(goal)}`, {'text-anchor': 'end', 'font-size': 11, 'fill-opacity': .85}));
    const cross = node('line', {y1: plotTop, y2: plotBottom, stroke: 'currentColor', 'stroke-opacity': 0, 'stroke-width': 1});
    if (type === 'line') {
      parts.push(cross);
      series.forEach((one, k) => {
        let d = '';
        one.values.forEach((value, i) => { if (value !== null) d += `${d && one.values.slice(0, i).some(before => before !== null) ? 'L' : 'M'}${x(i).toFixed(1)} ${y(value).toFixed(1)}`; });
        const known = one.values.map((value, i) => [value, i]).filter(([value]) => value !== null);
        if (!known.length) return;
        if (single && known.length > 1) parts.push(node('path', {d: `${d}L${x(known.at(-1)[1])} ${y(Math.max(bottom, 0))}L${x(known[0][1])} ${y(Math.max(bottom, 0))}z`, fill: paint[k], 'fill-opacity': .1}));
        parts.push(node('path', {d, fill: 'none', stroke: paint[k], 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'}));
        for (const [value, i] of known.length <= 12 && single ? known : known.slice(-1)) parts.push(node('circle', {cx: x(i), cy: y(value), r: 4, fill: paint[k]}));
        if (single) { const [value, i] = known.at(-1); const under = known.length > 1 && known.at(-2)[0] > value && y(value) + 20 < plotBottom; parts.push(text(Math.min(x(i), width - wide(short(value)) / 2), y(value) + (under ? 19 : -9), short(value), {'text-anchor': 'middle', 'font-weight': 600, 'fill-opacity': .9})); }
      });
    } else {
      const each = Math.min(24, Math.max(3, (band * .72 - 2 * (series.length - 1)) / series.length));
      const cap = single && band >= Math.max(...values.map(value => wide(short(value)))) + 4 && labels.length <= 12;
      labels.forEach((_, i) => series.forEach((one, k) => {
        const value = one.values[i];
        if (value === null || value === 0) return;
        const x0 = x(i) - (each * series.length + 2 * (series.length - 1)) / 2 + k * (each + 2);
        const tall = Math.max(2, Math.abs(y(value) - y(0)));
        const r = Math.min(4, tall, each / 2);
        const up = value > 0;
        parts.push(node('path', {d: up ? `M${x0} ${y(0)}v-${tall - r}q0 -${r} ${r} -${r}h${each - 2 * r}q${r} 0 ${r} ${r}v${tall - r}z` : `M${x0} ${y(0)}v${tall - r}q0 ${r} ${r} ${r}h${each - 2 * r}q${r} 0 ${r} -${r}v-${tall - r}z`, fill: colors[i] || paint[k]}));
        if (cap) parts.push(text(x(i), up ? y(value) - 5 : y(value) + 13, short(value), {'text-anchor': 'middle', 'font-weight': 600, 'fill-opacity': .85, 'font-size': 11}));
      }));
    }
    labels.forEach((label, i) => parts.push(press(node('rect', {x: left + band * i, y: 0, width: band, height, fill: 'transparent'}), () => {
      if (type === 'line') { cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('stroke-opacity', .35); }
      show(x(i), label, rowsAt(i));
    })));
    root.append(svg(width, height, says, ...parts), ...(single ? [] : [legend(series.map((one, k) => [paint[k], one.name]))]), tip);
    return root;
  }

  // 같은 칸에 다시 부르면 새 값으로 다시 그림. 폭이 바뀌어도(휴대폰을 돌림) 다시 그림
  const drawn = new WeakMap();
  function chart(box, options) {
    if (!box || typeof options !== 'object' || options === null) throw new Error('haru.chart(칸, {type, data})로 불러 주세요.');
    const draw = () => { box.replaceChildren(mount(box, options)); };
    drawn.get(box)?.disconnect();
    let last = box.clientWidth;
    const watch = new ResizeObserver(() => { if (box.clientWidth && Math.abs(box.clientWidth - last) > 1) { last = box.clientWidth; draw(); } });
    drawn.set(box, watch);
    draw();
    watch.observe(box);
  }
  return {chart, short, full, ticksOf, partsOf, shares, normal};
}
