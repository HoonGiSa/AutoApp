import test from 'node:test';
import assert from 'node:assert/strict';
import {createFileOpener, isApple} from '../public/hunbis/open-file.js';

// 대화의 첨부 파일 열기: 화면을 떠나지 않고 받아서, 아이폰은 공유 창으로 그 밖은 내려받기로

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 Chrome/131 Mobile';

// 브라우저 흉내: navigator·document·fetch·URL.createObjectURL
function browser({userAgent, share, canShare = () => true, status = 200}) {
  const log = {shared: [], saved: [], toasts: [], fetched: [], shown: 0};
  const listeners = {};
  const sheet = {
    open: false,
    showModal() { sheet.open = true; log.shown += 1; },
    close() { sheet.open = false; },
    querySelector: selector => (selector === 'button' ? {addEventListener: (type, fn) => { listeners[type] = fn; }} : nameBox),
  };
  const nameBox = {textContent: ''};
  Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {userAgent, maxTouchPoints: 5, canShare, share: async data => { log.shared.push(data.files[0].name); if (share) await share(log.shared.length); }}});
  globalThis.document = {body: {append() {}}, createElement: () => ({click() { log.saved.push(this.download); }, remove() {}})};
  globalThis.fetch = async (url, options) => { log.fetched.push({url, options}); return new Response('내용', {status}); };
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  const open = createFileOpener({sheet, toast: text => log.toasts.push(text)});
  return {log, sheet, nameBox, open, press: () => listeners.click()};
}
const FILE = {url: '/api/hunbis/file?id=f1', name: '여행.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};

test('isApple recognises iPhone and iPad (desktop-class) but not Android or a Mac without touch', () => {
  assert.equal(isApple({userAgent: IPHONE, maxTouchPoints: 5}), true);
  assert.equal(isApple({userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5}), true);
  assert.equal(isApple({userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0}), false);
  assert.equal(isApple({userAgent: ANDROID, maxTouchPoints: 5}), false);
});

test('on iPhone the file is fetched and handed to the share sheet without leaving the page', async () => {
  const t = browser({userAgent: IPHONE});
  await t.open(FILE);
  assert.deepEqual(t.log.fetched.map(f => f.url), [FILE.url]);
  assert.deepEqual(t.log.shared, ['여행.docx']);
  assert.deepEqual(t.log.saved, []);
  assert.equal(t.log.shown, 0);
  // 공유 창을 그냥 닫아도 끝난 것으로 봄 (시트·내려받기 없음)
  const closed = browser({userAgent: IPHONE, share: () => { throw Object.assign(new Error('닫음'), {name: 'AbortError'}); }});
  await closed.open(FILE);
  assert.equal(closed.log.shown, 0);
  assert.deepEqual(closed.log.saved, []);
});

test('when the share sheet is blocked the sheet asks for one more tap, then shares', async () => {
  const t = browser({userAgent: IPHONE, share: count => { if (count === 1) throw Object.assign(new Error('막힘'), {name: 'NotAllowedError'}); }});
  await t.open(FILE);
  assert.equal(t.sheet.open, true);
  assert.equal(t.nameBox.textContent, '여행.docx');
  await t.press();
  assert.equal(t.sheet.open, false);
  assert.deepEqual(t.log.shared, ['여행.docx', '여행.docx']);
  assert.equal(t.log.fetched.length, 1, '다시 받지 않음');
});

test('other devices download the file, and a failed fetch only shows a message', async () => {
  const android = browser({userAgent: ANDROID});
  await android.open(FILE);
  assert.deepEqual(android.log.saved, ['여행.docx']);
  assert.deepEqual(android.log.shared, []);
  const noShare = browser({userAgent: IPHONE, canShare: () => false});
  await noShare.open(FILE);
  assert.deepEqual(noShare.log.saved, ['여행.docx'], '공유할 수 없는 형식이면 내려받기');
  const failed = browser({userAgent: IPHONE, status: 404});
  await failed.open(FILE);
  assert.deepEqual(failed.log.toasts.at(-1), '파일을 받지 못했어요.');
  assert.deepEqual([...failed.log.shared, ...failed.log.saved], []);
});
