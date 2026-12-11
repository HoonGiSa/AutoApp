import {crc32, deflateRawSync} from 'node:zlib';

// 워드(.docx)·엑셀(.xlsx) 파일 만들기 (외부 패키지 없이). 하루의 뒤 작업(core/hunbis/work.mjs)이 씀:
// 일꾼 비서는 명령을 못 돌려 글만 쓸 수 있으므로, 일꾼이 쓴 마크다운·표를 하루 서버가 오피스 파일로 바꿉니다.
// 두 형식 모두 'XML 파일 여러 개를 ZIP으로 묶은 것'이라 ZIP 묶기와 XML 만들기만 있으면 됩니다.
// 지원: 워드 = 제목(#~###)·문단·글머리표·번호 목록·표·굵게·기울임·코드·인용, 엑셀 = 시트 여러 개·숫자·글·수식(=로 시작)·첫 줄 굵게·열 너비.

// ── ZIP ─────────────────────────
const DOS_TIME = 0;
const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // 2026-01-01 (만든 시각을 넣지 않아 같은 내용이면 같은 파일)

// entries [{name, data: Buffer|string}] → ZIP 파일(Buffer). 이름은 UTF-8.
export function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const packed = deflateRawSync(raw);
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); // 푸는 데 필요한 버전
    head.writeUInt16LE(0x0800, 2); // 이름이 UTF-8
    head.writeUInt16LE(8, 4); // deflate
    head.writeUInt16LE(DOS_TIME, 6);
    head.writeUInt16LE(DOS_DATE, 8);
    head.writeUInt32LE(crc32(raw), 10);
    head.writeUInt32LE(packed.length, 14);
    head.writeUInt32LE(raw.length, 18);
    head.writeUInt16LE(name.length, 22);
    head.writeUInt16LE(0, 24);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), head, name, packed]);
    const tail = Buffer.alloc(14); // 주석 길이(2)·디스크(2)·안쪽 속성(2)·바깥 속성(4)은 0, 마지막 4바이트가 이 파일의 위치
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from([0x50, 0x4b, 0x01, 0x02, 20, 0]), head, tail, name]));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

// ── XML ─────────────────────────
// XML에 못 쓰는 제어 문자는 빼고 기호를 바꿈
const esc = text => String(text)
  .replace(/[^\u0009\u000a\u000d -퟿-�\u{10000}-\u{10ffff}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DOC_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// ── 워드 ─────────────────────────
const FONT = '맑은 고딕';
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

// 한 줄 안의 꾸밈: **굵게** *기울임* `코드` [글](주소) → 글 조각 [{text, bold, italic, code}]
export function inlineRuns(line) {
  const runs = [];
  const pattern = /\*\*(.+?)\*\*|__(.+?)__|\*(.+?)\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let last = 0;
  for (const match of line.matchAll(pattern)) {
    if (match.index > last) runs.push({text: line.slice(last, match.index)});
    if (match[1] ?? match[2]) runs.push({text: match[1] ?? match[2], bold: true});
    else if (match[3]) runs.push({text: match[3], italic: true});
    else if (match[4]) runs.push({text: match[4], code: true});
    else runs.push({text: match[5] === match[6] ? match[6] : `${match[5]} (${match[6]})`});
    last = match.index + match[0].length;
  }
  if (last < line.length) runs.push({text: line.slice(last)});
  return runs;
}

const runXml = ({text, bold, italic, code}, base = {}) => {
  const props = [
    code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : '',
    bold || base.bold ? '<w:b/>' : '',
    italic || base.italic ? '<w:i/>' : '',
  ].join('');
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
};
const para = (text, {style = '', indent = 0, base = {}} = {}) => {
  const props = `${style ? `<w:pStyle w:val="${style}"/>` : ''}${indent ? `<w:ind w:left="${indent}"/>` : ''}`;
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${inlineRuns(text).map(run => runXml(run, base)).join('')}</w:p>`;
};

const tableCells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
const isDivider = line => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const BORDER = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`).join('');

function tableXml(rows) {
  const cols = Math.max(...rows.map(row => row.length));
  const body = rows.map((row, r) => `<w:tr>${Array.from({length: cols}, (_, c) =>
    `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${para(row[c] || '', {base: {bold: r === 0}})}</w:tc>`).join('')}</w:tr>`).join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${BORDER}</w:tblBorders></w:tblPr><w:tblGrid>${'<w:gridCol/>'.repeat(cols)}</w:tblGrid>${body}</w:tbl><w:p/>`;
}

// 마크다운 → 조각들 (워드·파워포인트·PDF가 같이 씀)
// [{type: 'heading', level, text} | {type: 'bullet'|'numbered', level(0부터), mark, text} | {type: 'quote'|'text', text} | {type: 'code', lines} | {type: 'table', rows} | {type: 'rule'}]
export function parseMarkdown(markdown) {
  const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { // 코드 블록: 닫는 줄까지 그대로
      const code = [];
      for (i += 1; i < lines.length && !/^\s*```/.test(lines[i]); i += 1) code.push(lines[i]);
      blocks.push({type: 'code', lines: code});
      continue;
    }
    if (line.includes('|') && isDivider(lines[i + 1] || '')) { // 표: 제목 줄 + 구분 줄 + 내용 줄들
      const rows = [tableCells(line)];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i += 1) rows.push(tableCells(lines[i]));
      i -= 1;
      blocks.push({type: 'table', rows});
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    const bullet = line.match(/^(\s*)[-*+•]\s+(.*)$/);
    const numbered = line.match(/^(\s*)(\d+[.)])\s+(.*)$/);
    const quote = line.match(/^\s*>\s?(.*)$/);
    if (!line.trim()) continue;
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) blocks.push({type: 'rule'});
    else if (heading) blocks.push({type: 'heading', level: heading[1].length, text: heading[2].replace(/\s+#+\s*$/, '')});
    else if (bullet) blocks.push({type: 'bullet', level: Math.floor(bullet[1].length / 2), mark: '•', text: bullet[2]});
    else if (numbered) blocks.push({type: 'numbered', level: Math.floor(numbered[1].length / 2), mark: numbered[2], text: numbered[3]});
    else if (quote) blocks.push({type: 'quote', text: quote[1]});
    else blocks.push({type: 'text', text: line.trim()});
  }
  return blocks;
}

// 마크다운 → 워드 본문 조각들
export function markdownBlocks(markdown) {
  return parseMarkdown(markdown).flatMap(block => {
    switch (block.type) {
      case 'code': return block.lines.map(line => `<w:p><w:pPr><w:ind w:left="360"/></w:pPr>${runXml({text: line, code: true})}</w:p>`);
      case 'table': return [tableXml(block.rows)];
      case 'rule': return ['<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr></w:pPr></w:p>'];
      case 'heading': return [para(block.text, {style: `Heading${Math.min(3, block.level)}`})];
      case 'bullet':
      case 'numbered': return [para(`${block.mark} ${block.text}`, {indent: 360 + block.level * 360})];
      case 'quote': return [para(block.text, {indent: 480, base: {italic: true}})];
      default: return [para(block.text)];
    }
  });
}

const headingStyle = (id, size, before) => `<w:style w:type="paragraph" w:styleId="Heading${id}"><w:name w:val="heading ${id}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${before}" w:after="120"/><w:outlineLvl w:val="${id - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;

export function docxFromMarkdown(markdown) {
  const body = markdownBlocks(markdown).join('') || '<w:p/>';
  return zip([
    {name: '[Content_Types].xml', data: `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`},
    {name: '_rels/.rels', data: `${XML_HEAD}<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="${DOC_REL}/officeDocument" Target="word/document.xml"/></Relationships>`},
    {name: 'word/_rels/document.xml.rels', data: `${XML_HEAD}<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="${DOC_REL}/styles" Target="styles.xml"/></Relationships>`},
    {name: 'word/styles.xml', data: `${XML_HEAD}<w:styles xmlns:w="${W_NS}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:eastAsia="${FONT}" w:cs="${FONT}"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${headingStyle(1, 36, 360)}${headingStyle(2, 28, 280)}${headingStyle(3, 24, 200)}</w:styles>`},
    {name: 'word/document.xml', data: `${XML_HEAD}<w:document xmlns:w="${W_NS}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`},
  ]);
}

// ── 엑셀 ─────────────────────────
const S_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const SHEETS_MAX = 20;
export const ROWS_MAX = 20000;

// CSV 글 → 줄들 (따옴표 안의 쉼표·줄바꿈·"" 처리)
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !cell) quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// CSV에서 온 글 가운데 숫자로 볼 것: 12, -3.5, 1,234 (0으로 시작하는 전화번호·우편번호와 긴 번호는 글 그대로)
const csvNumber = text => {
  const plain = text.trim().replace(/,(?=\d{3}(\D|$))/g, '');
  return /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(plain) ? Number(plain) : null;
};

const columnName = index => {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};
// 보이는 너비 어림: 한글·한자 등은 두 칸
const widthOf = text => [...String(text)].reduce((sum, ch) => sum + (ch.codePointAt(0) > 0x2e7f ? 2 : 1), 0);

function sheetXml(rows, {fromCsv}) {
  const widths = [];
  const body = rows.map((row, r) => {
    const cells = row.map((value, c) => {
      if (value === null || value === undefined || value === '') return '';
      const ref = `${columnName(c)}${r + 1}`;
      const style = r === 0 ? ' s="1"' : '';
      const number = typeof value === 'number' && Number.isFinite(value) ? value : fromCsv && typeof value === 'string' ? csvNumber(value) : null;
      const text = typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value);
      widths[c] = Math.max(widths[c] || 0, Math.min(60, widthOf(text.split('\n')[0])));
      if (number !== null) return `<c r="${ref}"${style}><v>${number}</v></c>`;
      if (/^=.+/.test(text)) return `<c r="${ref}"${style}><f>${esc(text.slice(1))}</f></c>`;
      return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
    }).join('');
    return cells ? `<row r="${r + 1}">${cells}</row>` : '';
  }).join('');
  const cols = widths.length ? `<cols>${Array.from(widths, (w, c) => `<col min="${c + 1}" max="${c + 1}" width="${Math.max(8, (w || 0) + 2)}" customWidth="1"/>`).join('')}</cols>` : '';
  return `${XML_HEAD}<worksheet xmlns="${S_NS}">${cols}<sheetData>${body}</sheetData></worksheet>`;
}

// 엑셀 시트 이름: 31자, \ / ? * [ ] : 못 씀, 같은 이름 안 됨
function sheetNames(sheets) {
  const used = new Set();
  return sheets.map((sheet, index) => {
    const base = String(sheet.name || '').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || `시트${index + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base.slice(0, 28)} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

// sheets [{name, rows: [[값…]…]}] → 엑셀 파일. 값: 숫자·글·true/false, '='로 시작하는 글은 수식. fromCsv면 숫자처럼 생긴 글을 숫자로
export function xlsxFromSheets(sheets, {fromCsv = false} = {}) {
  if (!Array.isArray(sheets) || !sheets.length || sheets.length > SHEETS_MAX) throw new Error('시트 수가 맞지 않아요.');
  for (const sheet of sheets) {
    if (!Array.isArray(sheet?.rows) || sheet.rows.length > ROWS_MAX || sheet.rows.some(row => !Array.isArray(row))) throw new Error('시트 내용이 맞지 않아요.');
  }
  const names = sheetNames(sheets);
  return zip([
    {name: '[Content_Types].xml', data: `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`},
    {name: '_rels/.rels', data: `${XML_HEAD}<Relationships xmlns="${RELS_NS}"><Relationship Id="rId1" Type="${DOC_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`},
    {name: 'xl/workbook.xml', data: `${XML_HEAD}<workbook xmlns="${S_NS}" xmlns:r="${DOC_REL}"><sheets>${names.map((name, i) => `<sheet name="${esc(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`},
    {name: 'xl/_rels/workbook.xml.rels', data: `${XML_HEAD}<Relationships xmlns="${RELS_NS}">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${DOC_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="${DOC_REL}/styles" Target="styles.xml"/></Relationships>`},
    // 글꼴 둘(보통·굵게), 셀 모양 둘(0 = 보통, 1 = 굵게: 첫 줄)
    {name: 'xl/styles.xml', data: `${XML_HEAD}<styleSheet xmlns="${S_NS}"><fonts count="2"><font><sz val="11"/><name val="${FONT}"/></font><font><b/><sz val="11"/><name val="${FONT}"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`},
    ...sheets.map((sheet, i) => ({name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sheet.rows, {fromCsv})})),
  ]);
}

export const xlsxFromCsv = (csv, name = '') => xlsxFromSheets([{name, rows: parseCsv(csv)}], {fromCsv: true});

// 일꾼이 쓴 JSON: {sheets: [{name, rows}]} 또는 줄 배열 하나
export function xlsxFromJson(text) {
  const data = JSON.parse(text);
  return xlsxFromSheets(Array.isArray(data) ? [{rows: data}] : data?.sheets);
}

// ── 파워포인트 ─────────────────────────
// 마크다운으로 쓴 발표 내용 → 슬라이드. '# 제목'이나 '## 제목'이 나올 때마다(또는 '---' 줄) 새 슬라이드.
// 맨 처음이 '# 제목'이면 표지(제목 + 아래 줄들은 부제). 내용이 한 장에 넘치면 '(계속)' 슬라이드로 나눔. 화면 비율 16:9.
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const P_ROOT = `xmlns:a="${A_NS}" xmlns:r="${DOC_REL}" xmlns:p="${P_NS}"`;
const EMU = 914400; // 1인치
const SLIDE_W = 12192000;
const SLIDE_H = 6858000;
const MARGIN = Math.round(0.6 * EMU);
const BODY_W = SLIDE_W - MARGIN * 2;
const BODY_TOP = Math.round(1.55 * EMU);
const BODY_H = Math.round(5.2 * EMU); // 본문이 들어갈 높이
const INK = '1F2937';
const SOFT = '6B7280';
const ACCENT = '3B82F6';
export const SLIDES_MAX = 100;

const pRun = ({text, bold, italic, code}, {size, color = INK, bold: baseBold = false}) =>
  `<a:r><a:rPr lang="ko-KR" sz="${size * 100}"${bold || baseBold ? ' b="1"' : ''}${italic ? ' i="1"' : ''}><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${code ? 'Consolas' : FONT}"/><a:ea typeface="${FONT}"/></a:rPr><a:t>${esc(text)}</a:t></a:r>`;
// 한 문단. mark가 있으면 글머리(• 또는 1.)를 앞에 두고 내어쓰기
function pPara(text, {size, color, bold, level = 0, mark = '', align = ''}) {
  const left = Math.round((level + (mark ? 1 : 0)) * 0.38 * EMU);
  const props = `<a:pPr${left ? ` marL="${left}"` : ''}${mark ? ` indent="${-Math.round(0.38 * EMU)}"` : ''}${align ? ` algn="${align}"` : ''}><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buNone/></a:pPr>`;
  const runs = [...(mark ? [{text: `${mark}\t`}] : []), ...inlineRuns(text)];
  return `<a:p>${props}${runs.map(run => pRun(run, {size, color, bold})).join('')}</a:p>`;
}
const textBox = (id, name, {x, y, w, h, anchor = 't'}, paragraphs) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs.join('') || '<a:p/>'}</p:txBody></p:sp>`;
const bar = (id, {x, y, w, h}) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="선"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${ACCENT}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;

const ROW_H = Math.round(0.46 * EMU);
const cellLine = side => `<a:${side} w="6350"><a:solidFill><a:srgbClr val="C5CAD3"/></a:solidFill></a:${side}>`;
function pTable(id, y, rows) {
  const cols = Math.max(...rows.map(row => row.length));
  const width = Math.floor(BODY_W / cols);
  const body = rows.map((row, r) => `<a:tr h="${ROW_H}">${Array.from({length: cols}, (_, c) =>
    `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${inlineRuns(row[c] || '').map(run => pRun(run, {size: 14, bold: r === 0})).join('')}</a:p></a:txBody><a:tcPr anchor="ctr">${['lnL', 'lnR', 'lnT', 'lnB'].map(cellLine).join('')}<a:solidFill><a:srgbClr val="${r === 0 ? 'E8EEF9' : 'FFFFFF'}"/></a:solidFill></a:tcPr></a:tc>`).join('')}</a:tr>`).join('');
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="표"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${MARGIN}" y="${y}"/><a:ext cx="${width * cols}" cy="${ROW_H * rows.length}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${`<a:gridCol w="${width}"/>`.repeat(cols)}</a:tblGrid>${body}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

// 본문 한 줄이 차지하는 높이 어림 (글자 크기 20pt 기준 한 줄에 한글 40자쯤, 길면 여러 줄)
const LINE_H = Math.round(0.47 * EMU);
const linesOf = (text, level = 0) => Math.max(1, Math.ceil(widthOf(text) / (78 - level * 6)));

// 마크다운 → 슬라이드 [{title, cover, items: [{kind: 'text', …} | {kind: 'table', rows}]}]
export function slidesFromMarkdown(markdown) {
  const slides = [];
  let current = null;
  const open = (title = '') => { current = {title, cover: false, items: []}; slides.push(current); };
  for (const block of parseMarkdown(markdown)) {
    if (block.type === 'rule') { current = null; continue; }
    if (block.type === 'heading' && block.level <= 2) {
      if (current && !current.title && !current.items.length) current.title = block.text; // '---' 바로 다음 제목
      else open(block.text);
      if (slides.length === 1 && block.level === 1) current.cover = true;
      continue;
    }
    if (!current) open();
    if (block.type === 'table') current.items.push({kind: 'table', rows: block.rows});
    else if (block.type === 'code') for (const line of block.lines) current.items.push({kind: 'text', text: `\`${line.replace(/`/g, "'") || ' '}\``, level: 0});
    else current.items.push({kind: 'text', text: block.text, level: block.level || 0, mark: block.mark || '', bold: block.type === 'heading', soft: block.type === 'quote'});
  }
  // 넘치는 내용은 다음 장으로 (표는 제목 줄을 다시 달아 나눔)
  const pages = [];
  for (const slide of slides) {
    if (slide.cover) { pages.push(slide); continue; }
    let page = {title: slide.title, items: []};
    let used = 0;
    const turn = () => { pages.push(page); page = {title: slide.title ? `${slide.title} (계속)` : '', items: []}; used = 0; };
    for (const item of slide.items) {
      if (item.kind === 'text') {
        const height = linesOf(item.text, item.level) * LINE_H;
        if (used && used + height > BODY_H) turn();
        page.items.push(item);
        used += height;
        continue;
      }
      const [head, ...rest] = item.rows;
      for (let at = 0; at < Math.max(1, rest.length);) {
        let room = Math.floor((BODY_H - used) / ROW_H) - 1; // 제목 줄을 뺀 자리
        if (room < 1) { turn(); room = Math.floor(BODY_H / ROW_H) - 1; }
        const rows = [head, ...rest.slice(at, at + room)];
        page.items.push({kind: 'table', rows});
        used += rows.length * ROW_H + Math.round(0.2 * EMU);
        at += room;
        if (at < rest.length) turn();
      }
    }
    pages.push(page);
  }
  return pages;
}

function slideXml(slide) {
  const shapes = [];
  let id = 2;
  if (slide.cover) {
    shapes.push(textBox(id++, '제목', {x: MARGIN, y: Math.round(2.1 * EMU), w: BODY_W, h: Math.round(1.6 * EMU), anchor: 'b'}, [pPara(slide.title, {size: 44, bold: true})]));
    shapes.push(bar(id++, {x: MARGIN, y: Math.round(3.9 * EMU), w: Math.round(1.2 * EMU), h: Math.round(0.07 * EMU)}));
    shapes.push(textBox(id++, '부제', {x: MARGIN, y: Math.round(4.2 * EMU), w: BODY_W, h: Math.round(1.6 * EMU)},
      slide.items.filter(item => item.kind === 'text').map(item => pPara(item.text, {size: 20, color: SOFT}))));
  } else {
    if (slide.title) {
      shapes.push(textBox(id++, '제목', {x: MARGIN, y: Math.round(0.45 * EMU), w: BODY_W, h: Math.round(0.8 * EMU), anchor: 'b'}, [pPara(slide.title, {size: 30, bold: true})]));
      shapes.push(bar(id++, {x: MARGIN, y: Math.round(1.33 * EMU), w: Math.round(0.9 * EMU), h: Math.round(0.05 * EMU)}));
    }
    let y = slide.title ? BODY_TOP : MARGIN;
    let group = [];
    let height = 0;
    const flush = () => {
      if (!group.length) return;
      shapes.push(textBox(id++, '내용', {x: MARGIN, y, w: BODY_W, h: height}, group));
      y += height;
      group = [];
      height = 0;
    };
    for (const item of slide.items) {
      if (item.kind === 'text') {
        group.push(pPara(item.text, {size: item.level ? 18 : 20, level: item.level, mark: item.mark, bold: item.bold, color: item.soft ? SOFT : INK}));
        height += linesOf(item.text, item.level) * LINE_H;
      } else {
        flush();
        shapes.push(pTable(id++, y, item.rows));
        y += item.rows.length * ROW_H + Math.round(0.2 * EMU);
      }
    }
    flush();
  }
  return `${XML_HEAD}<p:sld ${P_ROOT}><p:cSld><p:spTree>${GROUP}${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const themeColor = (name, value) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`;
const THEME_FONT = `<a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/><a:cs typeface=""/>`;
const PH_FILL = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const THEME = `${XML_HEAD}<a:theme xmlns:a="${A_NS}" name="Haru"><a:themeElements><a:clrScheme name="Haru">${[['dk1', INK], ['lt1', 'FFFFFF'], ['dk2', '374151'], ['lt2', 'F3F4F6'], ['accent1', ACCENT], ['accent2', 'F28C38'], ['accent3', '10B981'], ['accent4', '8B5CF6'], ['accent5', 'F59E0B'], ['accent6', 'EF4444'], ['hlink', '2563EB'], ['folHlink', '7C3AED']].map(([name, value]) => themeColor(name, value)).join('')}</a:clrScheme><a:fontScheme name="Haru"><a:majorFont>${THEME_FONT}</a:majorFont><a:minorFont>${THEME_FONT}</a:minorFont></a:fontScheme><a:fmtScheme name="Haru"><a:fillStyleLst>${PH_FILL.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="6350">${PH_FILL}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${PH_FILL.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const PPT_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml';

export function pptxFromMarkdown(markdown) {
  const slides = slidesFromMarkdown(markdown);
  if (!slides.length) slides.push({title: '', items: []});
  if (slides.length > SLIDES_MAX) throw new Error('슬라이드가 너무 많아요.');
  const rels = list => `${XML_HEAD}<Relationships xmlns="${RELS_NS}">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${DOC_REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
  return zip([
    {name: '[Content_Types].xml', data: `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="${PPT_TYPE}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${PPT_TYPE}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${PPT_TYPE}.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${PPT_TYPE}.slide+xml"/>`).join('')}</Types>`},
    {name: '_rels/.rels', data: rels([['officeDocument', 'ppt/presentation.xml']])},
    {name: 'ppt/presentation.xml', data: `${XML_HEAD}<p:presentation ${P_ROOT}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`},
    {name: 'ppt/_rels/presentation.xml.rels', data: rels([['slideMaster', 'slideMasters/slideMaster1.xml'], ['theme', 'theme/theme1.xml'], ...slides.map((_, i) => ['slide', `slides/slide${i + 1}.xml`])])},
    {name: 'ppt/theme/theme1.xml', data: THEME},
    {name: 'ppt/slideMasters/slideMaster1.xml', data: `${XML_HEAD}<p:sldMaster ${P_ROOT}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`},
    {name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: rels([['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']])},
    {name: 'ppt/slideLayouts/slideLayout1.xml', data: `${XML_HEAD}<p:sldLayout ${P_ROOT} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`},
    {name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: rels([['slideMaster', '../slideMasters/slideMaster1.xml']])},
    ...slides.flatMap((slide, i) => [
      {name: `ppt/slides/slide${i + 1}.xml`, data: slideXml(slide)},
      {name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: rels([['slideLayout', '../slideLayouts/slideLayout1.xml']])},
    ]),
  ]);
}

// ── PDF용 HTML ─────────────────────────
// 마크다운 → 인쇄용 HTML 문서 (core/pdf.mjs가 엣지의 'PDF로 인쇄'에 넘김). 글은 모두 글자 그대로 바꿔 넣어(esc) 일꾼이 쓴 HTML·스크립트는 동작하지 않고,
// 문서의 보안 정책으로 밖의 주소(그림·글꼴·스크립트)를 아예 못 부르게 함.
const htmlRuns = text => inlineRuns(text).map(run => {
  const inner = esc(run.text);
  return run.bold ? `<strong>${inner}</strong>` : run.italic ? `<em>${inner}</em>` : run.code ? `<code>${inner}</code>` : inner;
}).join('');

export function htmlFromMarkdown(markdown, title = '') {
  const body = parseMarkdown(markdown).map(block => {
    switch (block.type) {
      case 'code': return `<pre>${esc(block.lines.join('\n'))}</pre>`;
      case 'table': return `<table>${block.rows.map((row, r) => `<tr>${row.map(cell => `<${r ? 'td' : 'th'}>${htmlRuns(cell)}</${r ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table>`;
      case 'rule': return '<hr>';
      case 'heading': return `<h${Math.min(3, block.level)}>${htmlRuns(block.text)}</h${Math.min(3, block.level)}>`;
      case 'bullet':
      case 'numbered': return `<p class="item" style="margin-left:${1.4 + block.level * 1.4}em"><span class="mark">${esc(block.mark)}</span>${htmlRuns(block.text)}</p>`;
      case 'quote': return `<blockquote>${htmlRuns(block.text)}</blockquote>`;
      default: return `<p>${htmlRuns(block.text)}</p>`;
    }
  }).join('\n');
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>
@page { size: A4; margin: 20mm 18mm; }
body { font-family: '${FONT}', 'Malgun Gothic', sans-serif; font-size: 10.5pt; line-height: 1.65; color: #1f2937; }
h1 { font-size: 20pt; margin: 0 0 12pt; } h2 { font-size: 14.5pt; margin: 18pt 0 6pt; } h3 { font-size: 12pt; margin: 14pt 0 4pt; }
h1, h2, h3 { break-after: avoid; } p { margin: 0 0 7pt; }
p.item { text-indent: -1.4em; margin-bottom: 3pt; } .mark { display: inline-block; width: 1.4em; text-indent: 0; }
table { border-collapse: collapse; width: 100%; margin: 6pt 0 12pt; } th, td { border: 0.5pt solid #9ca3af; padding: 4pt 6pt; text-align: left; vertical-align: top; }
th { background: #eef2f9; } tr { break-inside: avoid; }
blockquote { margin: 0 0 7pt; padding-left: 10pt; border-left: 2pt solid #9ca3af; color: #4b5563; font-style: italic; }
pre, code { font-family: Consolas, monospace; font-size: 9.5pt; } pre { background: #f3f4f6; padding: 8pt; white-space: pre-wrap; }
hr { border: 0; border-top: 0.5pt solid #9ca3af; margin: 12pt 0; }
</style></head><body>
${body}
</body></html>`;
}
