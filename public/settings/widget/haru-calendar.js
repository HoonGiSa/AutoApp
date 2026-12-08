// 하루 캘린더 위젯 (아이폰 Scriptable 앱용). 하루 › 설정 › 홈 화면 위젯에서 복사해 Scriptable에 붙여 넣습니다.
// 하루 서버의 /api/widget/calendar 를 읽어 월 달력(일정은 색깔 점)과 다가오는 일정을 그립니다.
// 작은 위젯: 오늘 + 다가오는 일정 / 중간: 달력 + 일정 / 큰 위젯: 달력 + 일정 여러 개
// 테일스케일이 꺼져 서버에 못 닿으면 마지막으로 받은 내용을 보여 줍니다.
const HARU_URL = '__HARU_URL__';
const TOKEN = '__HARU_TOKEN__';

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

// 다가오는 일정 목록 (날짜가 바뀔 때마다 날짜 줄)
function drawEvents(parent, data, {max, size = 12}) {
  const box = parent.addStack();
  box.layoutVertically();
  box.spacing = 3;
  if (!data.upcoming.length) {
    text(box, '다가오는 일정이 없어요', {size, color: C.sub});
    return;
  }
  let lastDay = '';
  let used = 0;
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
    text(line, event.title, {size, bold: true});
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
    drawEvents(widget, data, {max: 6, size: 12});
    widget.addSpacer();
  } else if (family === 'large') {
    widget.setPadding(14, 12, 12, 12);
    title(widget, data, stale);
    widget.addSpacer(6);
    drawMonth(widget, data, {cell: 44, row: data.weeks.length > 5 ? 27 : 31, num: 12});
    widget.addSpacer(6);
    drawEvents(widget, data, {max: 6, size: 12});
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
    drawEvents(right, data, {max: 8, size: 11});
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
