// 하루 캘린더 위젯을 그리는 코드 (아이폰 Scriptable). 붙여 넣은 스크립트(haru-calendar.js)가 하루에서 받아 실행합니다.
// HARU_URL·TOKEN은 붙여 넣은 쪽이 넘겨 줌. 여기를 고치면 폰에 다시 붙여 넣지 않아도 다음 새로 고침 때 바뀝니다.
// 아주 큰 위젯(아이폰의 세로로 긴 위젯): 칸 안에 제목이 있는 달력 + 그 아래 오늘·다가오는 일정
// 큰 위젯: 달력 칸 안에 일정 제목 / 중간: 작은 달력(색깔 점) + 다가오는 일정 / 작은 위젯: 오늘 + 다가오는 일정
// 테일스케일이 꺼져 서버에 못 닿으면 마지막으로 받은 내용을 보여 줍니다.
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.cacheDirectory(), 'haru-calendar-widget.json');

async function load() {
  try {
    const request = new Request(`${HARU_URL}/api/widget/calendar`);
    request.headers = {Authorization: `Bearer ${TOKEN}`};
    request.timeoutInterval = 10;
    const data = await request.loadJSON();
    if (!data || !data.weeks) return {error: (data && data.error) || '하루에서 달력을 받지 못했어요.'};
    fm.writeString(cachePath, JSON.stringify(data));
    return {data};
  } catch (error) {
    if (fm.fileExists(cachePath)) return {data: JSON.parse(fm.readString(cachePath)), stale: true};
    return {error: '하루 서버에 닿지 못했어요. 테일스케일을 켜 주세요.'};
  }
}

const dyn = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const C = {
  bg: dyn('#fbf7f2', '#171412'),
  text: dyn('#2d2926', '#f5efe9'),
  sub: dyn('#8a8078', '#a39a92'),
  faint: dyn('#c9c1b9', '#5c544e'),
  sun: dyn('#d24b4b', '#ff9a8f'),
  sat: dyn('#3f6fd0', '#8fb4ff'),
  accent: dyn('#c8603f', '#f0946f'),
  onAccent: dyn('#ffffff', '#1c1815'),
};

function eventColor(data, name) {
  const pair = data.colors[name] || data.colors.gray;
  return dyn(pair[0], pair[1]);
}

function text(stack, value, {size = 12, color = C.text, bold = false, lines = 1} = {}) {
  const node = stack.addText(String(value));
  node.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  node.textColor = color;
  node.lineLimit = lines;
  return node;
}

// 글자 너비 어림 (글자 크기의 몇 배인지). 한글·한자는 정사각형, 영문·숫자·기호는 그보다 좁음
function charWidth(ch) {
  const code = ch.codePointAt(0);
  if (code >= 0x1100) return 1;
  if (ch === ' ') return 0.3;
  if ('.,:;!|\'`'.includes(ch)) return 0.32;
  if (ch >= '0' && ch <= '9') return 0.64;
  if (ch >= 'A' && ch <= 'Z') return 0.72;
  if (ch >= 'a' && ch <= 'z') return 0.58;
  return 0.64;
}

function textWidth(value, size) {
  let sum = 0;
  for (const ch of String(value)) sum += charWidth(ch) * size;
  return sum;
}

// 너비에 들어가는 데까지만 남기고 자름 (아이폰은 넘치는 글 끝에 …을 붙이는데, 그 대신 글자를 끝까지 채움)
function clip(value, width, size) {
  let out = '';
  let sum = 0;
  for (const ch of String(value)) {
    sum += charWidth(ch) * size;
    if (sum > width) break;
    out += ch;
  }
  return out;
}

// 달력: 한 칸 = 날짜 숫자 + 그 아래 색깔 점. cell: 칸 너비, row: 한 주 높이
function drawMonth(parent, data, {cell, row, num}) {
  const box = parent.addStack();
  box.layoutVertically();
  const head = box.addStack();
  data.weekdays.forEach((name, i) => {
    const slot = head.addStack();
    slot.size = new Size(cell, 14);
    slot.centerAlignContent();
    text(slot, name, {size: 9, bold: true, color: i === 0 ? C.sun : i === 6 ? C.sat : C.sub});
  });
  for (const week of data.weeks) {
    const line = box.addStack();
    for (const day of week) {
      const slot = line.addStack();
      slot.size = new Size(cell, row);
      slot.layoutVertically();
      const top = slot.addStack();
      top.size = new Size(cell, row - 6);
      top.centerAlignContent();
      const badge = top.addStack();
      badge.size = new Size(Math.min(cell - 2, row - 4), row - 6);
      badge.centerAlignContent();
      badge.cornerRadius = (row - 6) / 2;
      let color = day.tone === 'sun' ? C.sun : day.tone === 'sat' ? C.sat : C.text;
      if (day.other) color = C.faint;
      if (day.today) { badge.backgroundColor = C.accent; color = C.onAccent; }
      text(badge, day.n, {size: num, bold: true, color});
      const dots = slot.addStack();
      dots.size = new Size(cell, 5);
      dots.centerAlignContent();
      dots.spacing = 2;
      for (const name of day.other ? [] : day.dots) {
        const dot = dots.addStack();
        dot.size = new Size(4, 4);
        dot.cornerRadius = 2;
        dot.backgroundColor = eventColor(data, name);
      }
    }
  }
}

// 한 주에서 보일 줄 고르기: 칸 높이에 fit줄이 들어갈 때, 다 못 넣으면 마지막 줄은 +n (한 줄뿐이면 +n 대신 일정 하나를 보임)
// week: 그 주의 날 7개, bars: 서버가 준 {lanes, hidden} (없으면 날마다의 events로 만듦 — 예전에 받아 둔 자료)
function weekRows(week, bars, fit) {
  const lanes = bars ? bars.lanes : [];
  const hidden = bars ? bars.hidden.slice() : week.map(day => day.more || 0);
  if (!bars) week.forEach((day, from) => (day.events || []).forEach((event, i) => { (lanes[i] = lanes[i] || []).push({from, span: 1, t: event.t, c: event.c, bar: event.bar}); }));
  const over = hidden.some(count => count > 0);
  const keep = lanes.length + (over ? 1 : 0) <= fit ? lanes.length : Math.max(1, fit - 1);
  for (const lane of lanes.slice(keep)) for (const seg of lane) for (let d = seg.from; d < seg.from + seg.span; d++) hidden[d] += 1;
  return {lanes: lanes.slice(0, keep), more: keep < fit && hidden.some(count => count > 0) ? hidden : null};
}

// 달력 경계선(회색): 주 사이 가로줄을 그림 한 장으로 그려 달력 뒤에 깝니다. 세로줄은 두지 않음(사용자 결정 2026-12-10)
// 밝은 바탕·검은 바탕 둘 다에서 보이도록 반투명 회색 하나를 씀. 그리기 기능이 없는 곳에서는 선 없이 그림
function gridLines(width, height, {cell, head, row, weeks}) {
  if (typeof DrawContext === 'undefined') return null;
  try {
    const ctx = new DrawContext();
    ctx.size = new Size(width, height);
    ctx.opaque = false;
    ctx.respectScreenScale = true;
    ctx.setStrokeColor(new Color('#8f8a86', 0.45));
    ctx.setLineWidth(0.5);
    const line = (x1, y1, x2, y2) => {
      const path = new Path();
      path.move(new Point(x1, y1));
      path.addLine(new Point(x2, y2));
      ctx.addPath(path);
      ctx.strokePath();
    };
    for (let w = 0; w <= weeks; w++) line(0, Math.min(head + row * w, height - 0.5), width, Math.min(head + row * w, height - 0.5));
    return ctx.getImage();
  } catch (error) {
    return null;
  }
}

// 큰 위젯의 달력: 칸 안에 날짜와 일정 제목 (하루 캘린더의 펼친 달력처럼). 종일·여러 날은 색 막대(여러 날은 칸을 넘어 한 줄로 이어짐), 시간 일정은 왼쪽 색 줄 + 글자
// width·height: 달력이 쓸 수 있는 크기. 칸 높이에 맞는 만큼만 제목을 넣고 넘치면 +n
function drawBigMonth(parent, data, {width, height}) {
  const cell = Math.floor(width / 7);
  const HEAD = 14;
  const NUM = 16;
  const LINE = 12;
  const row = Math.floor((height - HEAD) / data.weeks.length);
  const fit = Math.max(1, Math.floor((row - NUM - 2) / LINE));
  const box = parent.addStack();
  box.layoutVertically();
  box.size = new Size(cell * 7, HEAD + row * data.weeks.length);
  const lines = gridLines(cell * 7, HEAD + row * data.weeks.length, {cell, head: HEAD, row, weeks: data.weeks.length});
  if (lines) box.backgroundImage = lines;
  const head = box.addStack();
  data.weekdays.forEach((name, i) => {
    const slot = head.addStack();
    slot.size = new Size(cell, HEAD);
    slot.centerAlignContent();
    text(slot, name, {size: 9, bold: true, color: i === 0 ? C.sun : i === 6 ? C.sat : C.sub});
  });
  data.weeks.forEach((week, index) => {
    const line = box.addStack();
    line.size = new Size(cell * 7, row);
    line.layoutVertically();
    // 날짜 숫자 줄
    const top = line.addStack();
    for (const day of week) {
      const slot = top.addStack();
      slot.size = new Size(cell, NUM);
      slot.centerAlignContent();
      const badge = slot.addStack();
      badge.size = new Size(20, NUM);
      badge.centerAlignContent();
      badge.cornerRadius = NUM / 2;
      let color = day.tone === 'sun' ? C.sun : day.tone === 'sat' ? C.sat : C.text;
      if (day.other) color = C.faint;
      if (day.today) { badge.backgroundColor = C.accent; color = C.onAccent; }
      text(badge, day.n, {size: 11, bold: true, color});
    }
    // 일정 줄: 한 줄은 그 주 너비 전체, 일정마다 걸친 칸만큼의 너비
    const rows = weekRows(week, data.bars && data.bars[index], fit);
    for (const lane of rows.lanes) {
      const strip = line.addStack();
      strip.size = new Size(cell * 7, LINE - 1);
      let at = 0;
      for (const seg of lane) {
        if (seg.from > at) strip.addSpacer((seg.from - at) * cell);
        const chip = strip.addStack();
        chip.size = new Size(seg.span * cell - 2, LINE - 1);
        chip.cornerRadius = 2;
        chip.centerAlignContent();
        const paint = eventColor(data, seg.c);
        // 글이 쓸 수 있는 너비. 남는 자리는 딱 그만큼만 띄움: 늘어나는 빈칸(addSpacer())은 최소 너비가 있어 글 자리를 빼앗고 …이 붙음
        const room = seg.span * cell - 2 - (seg.bar ? 2 : 4);
        const label = clip(seg.t, room, 8);
        if (seg.bar) {
          chip.backgroundColor = paint;
          chip.setPadding(0, 2, 0, 0);
          text(chip, label, {size: 8, bold: true, color: C.onAccent});
        } else {
          const stripe = chip.addStack();
          stripe.size = new Size(2, LINE - 3);
          stripe.backgroundColor = paint;
          chip.addSpacer(2);
          text(chip, label, {size: 8, bold: true, color: week[seg.from].other ? C.faint : C.text});
        }
        const rest = Math.floor(room - textWidth(label, 8));
        if (rest > 0) chip.addSpacer(rest);
        strip.addSpacer(2);
        at = seg.from + seg.span;
      }
      if (at < 7) strip.addSpacer((7 - at) * cell);
      line.addSpacer(1);
    }
    if (rows.more) {
      const strip = line.addStack();
      strip.size = new Size(cell * 7, LINE - 1);
      for (const count of rows.more) {
        const slot = strip.addStack();
        slot.size = new Size(cell, LINE - 1);
        slot.setPadding(0, 3, 0, 0);
        if (count) text(slot, `+${count}`, {size: 8, bold: true, color: C.sub});
        slot.addSpacer();
      }
    }
    line.addSpacer();
  });
}

// 큰·중간 위젯의 크기 어림 (Scriptable은 위젯 크기를 알려 주지 않아 화면 너비로 계산: 390 → 338×354, 430 → 364×382)
// ratio: 높이 ÷ 너비 (큰 위젯 1.047, 아이폰의 세로로 긴 아주 큰 위젯 1.62 — 402 화면에서 348×564)
function widgetSize(ratio = 1.047) {
  const screen = Device.screenSize();
  const width = Math.round(Math.min(screen.width, screen.height) * 0.855);
  return {width, height: Math.round(width * ratio)};
}

// 다가오는 일정 목록 (날짜가 바뀔 때마다 날짜 줄)
// width: 목록 너비 (제목을 이 안에 들어가는 데까지만 남김)
function drawEvents(parent, data, {max, size = 12, todayLine = false, width = 0}) {
  const box = parent.addStack();
  box.layoutVertically();
  box.spacing = 3;
  if (!data.upcoming.length) {
    text(box, '다가오는 일정이 없어요', {size, color: C.sub});
    return;
  }
  let lastDay = '';
  let used = 0;
  // 오늘 남은 일정이 없으면 그렇다고 한 줄 (아래 목록이 다른 날부터 시작하므로)
  if (todayLine && !data.upcoming[0].today) {
    text(box, '오늘', {size: size - 2, bold: true, color: C.accent});
    text(box, '남은 일정이 없어요', {size, color: C.sub});
    used = 2;
  }
  for (const event of data.upcoming) {
    const needs = event.day === lastDay ? 1 : 2;
    if (used + needs > max) break;
    if (event.day !== lastDay) {
      text(box, event.day, {size: size - 2, bold: true, color: event.today ? C.accent : C.sub});
      lastDay = event.day;
    }
    const line = box.addStack();
    line.centerAlignContent();
    line.spacing = 5;
    const stripe = line.addStack();
    stripe.size = new Size(3, size + 2);
    stripe.cornerRadius = 1.5;
    stripe.backgroundColor = eventColor(data, event.color);
    text(line, event.time, {size: size - 2, color: C.sub});
    const room = width - 3 - 5 - textWidth(event.time, size - 2) - 5;
    text(line, width ? clip(event.title, room, size) : event.title, {size, bold: true});
    used += needs;
  }
}

function title(parent, data, stale) {
  const line = parent.addStack();
  line.centerAlignContent();
  text(line, data.title, {size: 16, bold: true});
  line.addSpacer(4);
  text(line, data.year, {size: 11, color: C.sub});
  line.addSpacer();
  text(line, stale ? '연결 안 됨' : '하루', {size: 10, color: stale ? C.sun : C.sub});
}

function build(result, family) {
  const widget = new ListWidget();
  widget.backgroundColor = C.bg;
  widget.url = `${HARU_URL}/calendar/`;
  // 폰이 정하는 주기로만 새로 고쳐짐 (30분 뒤부터 다시 받아도 된다고 알림)
  widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);
  if (result.error) {
    widget.setPadding(14, 14, 14, 14);
    text(widget, '하루 캘린더', {size: 14, bold: true});
    widget.addSpacer(6);
    text(widget, result.error, {size: 12, color: C.sub, lines: 4});
    return widget;
  }
  const {data, stale} = result;
  if (family === 'small') {
    widget.setPadding(12, 12, 12, 12);
    text(widget, data.today.label, {size: 13, bold: true, color: C.accent});
    widget.addSpacer(6);
    drawEvents(widget, data, {max: 6, size: 12, width: Math.round((widgetSize().width - 22) / 2) - 24});
    widget.addSpacer();
  } else if (family !== 'medium') {
    // 큰 위젯: 달력이 위젯을 가득 채움(칸마다 일정 제목). 아주 큰 위젯(세로로 긴 것): 달력 아래에 오늘·다가오는 일정
    const tall = family !== 'large' && !Device.isPad();
    const PAD = 10;
    const size = widgetSize(tall ? 1.62 : 1.047);
    const room = size.height - PAD * 2 - 2 - 24 - 4;
    const monthHeight = tall ? Math.round(room * 0.62) : room;
    widget.setPadding(PAD + 2, PAD, PAD, PAD);
    title(widget, data, stale);
    widget.addSpacer(4);
    drawBigMonth(widget, data, {width: size.width - PAD * 2, height: monthHeight});
    if (tall) {
      widget.addSpacer(8);
      const list = widget.addStack();
      list.setPadding(0, 4, 0, 0);
      drawEvents(list, data, {max: Math.max(3, Math.floor((room - monthHeight - 8) / 18)), size: 13, todayLine: true, width: size.width - PAD * 2 - 4});
    }
    widget.addSpacer();
  } else {
    widget.setPadding(10, 10, 10, 12);
    const columns = widget.addStack();
    columns.spacing = 10;
    const left = columns.addStack();
    left.layoutVertically();
    title(left, data, stale);
    left.addSpacer(2);
    drawMonth(left, data, {cell: 22, row: data.weeks.length > 5 ? 17 : 20, num: 9});
    const right = columns.addStack();
    right.layoutVertically();
    drawEvents(right, data, {max: 8, size: 11, width: widgetSize().width - 22 - 10 - 22 * 7});
    right.addSpacer();
  }
  return widget;
}

const result = await load();
const family = config.widgetFamily || 'large';
const widget = build(result, family);
if (config.runsInWidget) {
  Script.setWidget(widget);
} else if (family === 'small') {
  await widget.presentSmall();
} else if (family === 'medium') {
  await widget.presentMedium();
} else {
  await widget.presentLarge();
}
Script.complete();
