import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32, inflateRawSync} from 'node:zlib';
import {EventEmitter} from 'node:events';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {docxFromMarkdown, htmlFromMarkdown, inlineRuns, parseCsv, pptxFromMarkdown, slidesFromMarkdown, xlsxFromCsv, xlsxFromJson, xlsxFromSheets, zip} from '../core/office.mjs';
import {createPdfMaker} from '../core/pdf.mjs';

// 워드·엑셀 파일 만들기: ZIP 묶음이 제대로인지, 안의 XML에 내용이 들어갔는지

// ZIP을 다시 풀어 {이름: 글} (끝의 목록을 읽고 파일마다 압축을 풂)
function unzip(buffer) {
  const end = buffer.length - 22;
  assert.equal(buffer.readUInt32LE(end), 0x06054b50, '끝 표시');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const files = {};
  for (let i = 0; i < count; i += 1) {
    assert.equal(buffer.readUInt32LE(at), 0x02014b50, '목록 표시');
    const crc = buffer.readUInt32LE(at + 16);
    const packed = buffer.readUInt32LE(at + 20);
    const size = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    assert.equal(buffer.readUInt32LE(local), 0x04034b50, '파일 표시');
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = inflateRawSync(buffer.subarray(start, start + packed));
    assert.equal(data.length, size);
    assert.equal(crc32(data), crc);
    files[name] = data.toString('utf8');
    at += 46 + nameLength;
  }
  assert.equal(at, end, '목록이 끝 표시 바로 앞에서 끝남');
  return files;
}

test('zip packs files that unpack to the same content', () => {
  const files = unzip(zip([{name: 'a.txt', data: 'hello'}, {name: '폴더/한글.xml', data: Buffer.from('<x>가나다</x>')}]));
  assert.deepEqual(files, {'a.txt': 'hello', '폴더/한글.xml': '<x>가나다</x>'});
});

test('markdown becomes a Word document with headings, lists, tables and inline styles', () => {
  const files = unzip(docxFromMarkdown([
    '# 겨울 여행기', '', '첫 문단에 **굵은 글**과 *기울임*, `코드`가 있어요.', '', '## 준비물',
    '- 장갑', '  - 속장갑', '1. 표 예매', '> 인용한 말', '', '| 날짜 | 장소 |', '|---|---|', '| 1일 | 강릉 <바다> & 커피 |', '', '```', 'a < b', '```', '---',
  ].join('\n')));
  assert.deepEqual(Object.keys(files).sort(), ['[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/styles.xml']);
  const doc = files['word/document.xml'];
  assert.match(doc, /<w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t xml:space="preserve">겨울 여행기<\/w:t>/);
  assert.match(doc, /<w:pStyle w:val="Heading2"\/>/);
  assert.match(doc, /<w:rPr><w:b\/><\/w:rPr><w:t xml:space="preserve">굵은 글</);
  assert.match(doc, /<w:rPr><w:i\/><\/w:rPr><w:t xml:space="preserve">기울임</);
  assert.match(doc, /Consolas[^>]*\/><\/w:rPr><w:t xml:space="preserve">코드</);
  assert.match(doc, /<w:ind w:left="360"\/><\/w:pPr><w:r><w:t xml:space="preserve">• 장갑</);
  assert.match(doc, /<w:ind w:left="720"\/><\/w:pPr><w:r><w:t xml:space="preserve">• 속장갑</);
  assert.match(doc, />1\. 표 예매</);
  assert.equal(doc.match(/<w:tr>/g).length, 2, '표: 제목 줄 + 내용 한 줄 (구분 줄은 뺌)');
  assert.equal(doc.match(/<w:gridCol\/>/g).length, 2);
  assert.match(doc, /강릉 &lt;바다&gt; &amp; 커피/);
  assert.match(doc, /a &lt; b/);
  assert.ok(!doc.includes('```') && !doc.includes('|---'));
  assert.match(files['word/styles.xml'], /w:styleId="Heading3"/);
  // 비어 있어도 열리는 문서
  assert.match(unzip(docxFromMarkdown(''))['word/document.xml'], /<w:body><w:p\/><w:sectPr>/);
});

test('inline markdown splits into runs and keeps link addresses', () => {
  assert.deepEqual(inlineRuns('가 **나** 다'), [{text: '가 '}, {text: '나', bold: true}, {text: ' 다'}]);
  assert.deepEqual(inlineRuns('[하루](https://example.com/a) 봐요'), [{text: '하루 (https://example.com/a)'}, {text: ' 봐요'}]);
});

test('csv parsing handles quotes, commas and line breaks inside cells', () => {
  assert.deepEqual(parseCsv('이름,메모\r\n"김, 하루","줄1\n줄2"\n"따옴표 "" 하나",\n'), [['이름', '메모'], ['김, 하루', '줄1\n줄2'], ['따옴표 " 하나', '']]);
});

test('csv becomes a sheet: numbers as numbers, phone-like text kept, formulas, bold header', () => {
  const files = unzip(xlsxFromCsv('품목,값,전화\n사과,"1,200",010-1234\n배,3.5,0212\n합계,=SUM(B2:B3),\n', '가계부'));
  const sheet = files['xl/worksheets/sheet1.xml'];
  assert.match(files['xl/workbook.xml'], /<sheet name="가계부" sheetId="1" r:id="rId1"\/>/);
  assert.match(sheet, /<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">품목</);
  assert.match(sheet, /<c r="B2"><v>1200<\/v><\/c>/);
  assert.match(sheet, /<c r="B3"><v>3\.5<\/v><\/c>/);
  assert.match(sheet, /<c r="C2" t="inlineStr"><is><t xml:space="preserve">010-1234</);
  assert.match(sheet, /<c r="C3" t="inlineStr"><is><t xml:space="preserve">0212</, '0으로 시작하면 글 그대로');
  assert.match(sheet, /<c r="B4"><f>SUM\(B2:B3\)<\/f><\/c>/);
  assert.match(sheet, /<cols><col min="1" max="1"/);
  assert.match(files['[Content_Types].xml'], /worksheets\/sheet1\.xml/);
});

test('json becomes several sheets with safe unique names, and bad input throws', () => {
  const files = unzip(xlsxFromJson(JSON.stringify({sheets: [
    {name: '1월/수입', rows: [['항목', '금액'], ['월급', 100], ['전화', '0101']]},
    {name: '1월/수입', rows: [[true, null, '=A1']]},
    {rows: []},
  ]})));
  assert.match(files['xl/workbook.xml'], /name="1월 수입" sheetId="1".*name="1월 수입 2" sheetId="2".*name="시트3" sheetId="3"/);
  assert.match(files['xl/worksheets/sheet1.xml'], /<c r="B2"><v>100<\/v><\/c>/);
  assert.match(files['xl/worksheets/sheet1.xml'], /<c r="B3" t="inlineStr"><is><t xml:space="preserve">0101</, 'JSON의 글은 숫자로 바꾸지 않음');
  assert.match(files['xl/worksheets/sheet2.xml'], /TRUE.*<c r="C1" s="1"><f>A1<\/f>/);
  assert.equal(Object.keys(unzip(xlsxFromJson('[["a",1]]'))).filter(name => name.startsWith('xl/worksheets/')).length, 1, '줄 배열 하나도 받음');
  assert.throws(() => xlsxFromJson('{"sheets": []}'));
  assert.throws(() => xlsxFromJson('{"sheets": [{"rows": "x"}]}'));
  assert.throws(() => xlsxFromJson('not json'));
  assert.throws(() => xlsxFromSheets([{rows: [1, 2]}]));
});

test('markdown becomes slides: cover, one slide per heading, tables, and overflow continues on the next slide', () => {
  const deck = ['# 여행 계획', '하루가 만든 자료', '', '## 일정', '- 첫날: **바다**', '  - 오후 도착', '1. 예매', '', '## 비용', '| 항목 | 금액 |', '|---|---|', '| 기차 | 5만 <원> |', '', '---', '제목 없는 장',
    '', '## 준비물', ...Array.from({length: 16}, (_, i) => `- 준비물 ${i + 1}`)].join('\n');
  const slides = slidesFromMarkdown(deck);
  assert.deepEqual(slides.map(s => `${s.cover ? '표지:' : ''}${s.title}`), ['표지:여행 계획', '일정', '비용', '', '준비물', '준비물 (계속)']);
  assert.equal(slides[4].items.length + slides[5].items.length, 16, '넘친 줄은 다음 장으로');

  const files = unzip(pptxFromMarkdown(deck));
  const names = Object.keys(files);
  assert.equal(names.filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).length, 6);
  for (const part of ['ppt/presentation.xml', 'ppt/theme/theme1.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/slides/_rels/slide6.xml.rels']) assert.ok(names.includes(part), part);
  assert.equal(files['ppt/presentation.xml'].match(/<p:sldId /g).length, 6);
  assert.match(files['ppt/_rels/presentation.xml.rels'], /Id="rId8"[^>]*slides\/slide6\.xml/);
  assert.match(files['[Content_Types].xml'], /slides\/slide6\.xml/);
  assert.match(files['ppt/slides/slide1.xml'], /sz="4400" b="1".*<a:t>여행 계획<\/a:t>/);
  assert.match(files['ppt/slides/slide1.xml'], /<a:t>하루가 만든 자료<\/a:t>/);
  const plan = files['ppt/slides/slide2.xml'];
  assert.match(plan, /sz="3000" b="1".*<a:t>일정<\/a:t>/);
  assert.match(plan, /<a:t>•\t<\/a:t>.*b="1".*<a:t>바다<\/a:t>/);
  assert.match(plan, /sz="1800".*<a:t>오후 도착<\/a:t>/, '들여 쓴 줄은 조금 작게');
  assert.match(plan, /<a:t>1\.\t<\/a:t>/);
  const cost = files['ppt/slides/slide3.xml'];
  assert.equal(cost.match(/<a:tr /g).length, 2);
  assert.equal(cost.match(/<a:gridCol /g).length, 2);
  assert.match(cost, /5만 &lt;원&gt;/);
  // 비어 있어도 한 장짜리 발표
  assert.equal(Object.keys(unzip(pptxFromMarkdown(''))).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).length, 1);
});

test('markdown becomes printable HTML with everything escaped and no outside loading', () => {
  const html = htmlFromMarkdown(['# 안내 <b>문</b>', '본문 **굵게** <script>alert(1)</script>', '- 하나', '| 가 | 나 |', '|---|---|', '| 1 | <img src=x> |', '> 인용'].join('\n'), '제목 "따옴표"');
  assert.match(html, /default-src 'none'; style-src 'unsafe-inline'/);
  assert.match(html, /<title>제목 &quot;따옴표&quot;<\/title>/);
  assert.match(html, /<h1>안내 &lt;b&gt;문&lt;\/b&gt;<\/h1>/);
  assert.match(html, /<strong>굵게<\/strong> &lt;script&gt;/);
  assert.ok(!html.includes('<script') && !html.includes('<img'));
  assert.match(html, /<th>가<\/th><th>나<\/th>/);
  assert.match(html, /<td>1<\/td><td>&lt;img src=x&gt;<\/td>/);
  assert.match(html, /<blockquote>인용<\/blockquote>/);
});

test('the PDF maker prints the HTML with a headless browser and cleans up', async () => {
  const runs = [];
  const fakeSpawn = (browser, args) => {
    const out = args.find(arg => arg.startsWith('--print-to-pdf=')).slice('--print-to-pdf='.length);
    const page = fileURLToPath(args.at(-1));
    runs.push({browser, args, page, html: readFileSync(page, 'utf8')});
    const child = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => { if (runs.length !== 2) writeFileSync(out, '%PDF-1.7 fake'); child.emit('close', 0); });
    return child;
  };
  const pdf = createPdfMaker({browser: 'C:/edge.exe', spawnImpl: fakeSpawn});
  assert.equal(pdf.available, true);
  assert.equal((await pdf.fromMarkdown('# 안내문', '안내')).toString(), '%PDF-1.7 fake');
  assert.equal(runs[0].browser, 'C:/edge.exe');
  assert.ok(runs[0].args.includes('--headless') && runs[0].args.some(arg => arg.startsWith('--user-data-dir=')));
  assert.match(runs[0].html, /<h1>안내문<\/h1>/);
  assert.ok(!existsSync(runs[0].page), '임시 폴더는 지움');
  await assert.rejects(pdf.fromMarkdown('두 번째는 파일이 안 생김'), '브라우저가 PDF를 못 만들면 실패');
  assert.equal((await pdf.fromMarkdown('세 번째')).toString(), '%PDF-1.7 fake', '실패한 뒤에도 다음 것은 됨');
  const none = createPdfMaker({browser: null});
  assert.equal(none.available, false);
  await assert.rejects(none.fromMarkdown('x'));
});
