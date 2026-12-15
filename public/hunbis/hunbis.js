// 하루 탭: AI 비서 하루와 대화 (말풍선은 카카오톡식, 대화 목록은 GPT처럼 왼쪽 패널). 서버는 core/hunbis/messenger.mjs (/api/hunbis/...).
// - 대화는 여러 개이고 하루도 대화마다 기억이 따로입니다. 새 대화는 첫 글을 보낼 때 만들어집니다(제목은 첫 글 앞부분).
// - 대화 기록은 서버 DB에 있어 아이폰·노트북에서 같은 대화를 봅니다. 위로 올리면 이전 글을 더 불러옵니다.
// - 보내면 답이 오는 대로 조금씩 그립니다. 화면을 닫아도 답은 서버가 받아 저장하고, 다시 열면 보입니다.
// - 사진(큰 사진은 보내기 전에 줄임)·파일(PDF·텍스트)을 먼저 올려 두고, 보낼 때 함께 붙입니다.
import {sidePanel, toast} from '/shell.js';
import {renderMarkdown} from '/hunbis/markdown.js';
import {disablePush, enablePush, pushState} from '/push.js';
import {createVoice, voiceSupported} from '/hunbis/voice.js';
import {readVolumeLevel, VOLUME_NAMES} from '/hunbis/voice-volume.js';
import {migrateOldPrefs, readPrefs, savePref} from '/hunbis/prefs.js';
import {createFileOpener, isApple} from '/hunbis/open-file.js';
import {exploreView, startText} from '/hunbis/explore.js';

const log = document.getElementById('log');
const statusLine = document.getElementById('status');
const form = document.getElementById('composer');
const input = document.getElementById('input');
const sendButton = document.getElementById('send');
const tray = document.getElementById('tray');
const sheet = document.getElementById('attach-sheet');
const photoInput = document.getElementById('photo-input');
const fileInput = document.getElementById('file-input');

const MAX_FILES = 8;
const PHOTO_EDGE = 2048; // 사진 긴 변 최대 px (보내기 전에 줄임)
// 문서 파일(워드·엑셀·파워포인트·한글)은 하루가 작업으로 읽고 고침. 브라우저가 형식을 제각각(또는 비워서) 알려 줘서 확장자로 정함
// 글로 읽을 수 있는 파일(코드·설정·자막 등)은 모두 글 파일(text/plain)로 올려 하루가 바로 읽음
const TEXT_EXTS = ['tsv', 'xml', 'yaml', 'yml', 'log', 'ini', 'toml', 'conf', 'env', 'srt', 'vtt', 'tex', 'svg', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'vue', 'css', 'scss', 'py', 'ipynb', 'java', 'kt', 'swift',
  'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'sh', 'bat', 'ps1', 'sql', 'r', 'lua', 'dart'];
const FILE_TYPES = {...Object.fromEntries(TEXT_EXTS.map(ext => [ext, 'text/plain'])),
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv', json: 'application/json', html: 'text/html', htm: 'text/html',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf', epub: 'application/epub+zip', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', hwp: 'application/x-hwp', hwpx: 'application/vnd.hancom.hwpx', zip: 'application/zip'};
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif'];
const GROUP_MS = 60 * 1000; // 같은 사람이 1분 안에 이어 보낸 글은 한 무리 (프로필·이름은 처음만, 시간은 마지막만)
const POLL_MS = 3000;

const state = {
  conversationId: null, // 보고 있는 대화 (null = 아직 글을 보내지 않은 새 대화)
  conversations: [], // 대화 목록 [{id, title, createdAt, updatedAt, pending}] (최근 것부터)
  messages: [], // 시간순 [{id, role, text, status, createdAt, files}]
  hasMore: false,
  loadingOlder: false,
  streaming: false, // 이 화면에서 보내고 답을 받는 중
  working: 0, // 이 대화에서 하루가 뒤에서 하는 중인 작업 수 (끝나면 결과 글이 올라옴)
  works: [], // 그 작업들 [{id, task, startedAt, step?}] — 작업 카드(무슨 일인지 + 중지 단추)
  attachments: [], // [{key, file, name, mime, preview, uploaded, error}]
  exploring: false, // 대화 대신 둘러보기를 보는 중
};

const goLogin = () => location.replace(`/login/?${new URLSearchParams({next: location.pathname})}`);

async function api(path, options) {
  const response = await fetch(path, options);
  if (response.status === 401) goLogin();
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(data.error || '요청을 처리하지 못했어요.');
    error.status = response.status;
    throw error;
  }
  return response;
}

// ── 그리기 ─────────────────────────
const timeText = ms => new Intl.DateTimeFormat('ko-KR', {hour: 'numeric', minute: '2-digit'}).format(ms);
const dayText = ms => new Intl.DateTimeFormat('ko-KR', {year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'}).format(ms);
const dayKey = ms => new Date(ms).toDateString();
const sizeText = bytes => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;
const isImage = mime => IMAGE_TYPES.includes(mime);
const FILE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';

function el(tag, className, html) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

function avatar() {
  const node = el('span', 'chat-avatar');
  node.textContent = '하';
  node.setAttribute('aria-hidden', 'true');
  return node;
}

// 말풍선 안 내용: 하루는 글 꾸미기(굵게·링크·목록), 내 글은 그대로
function fillBubble(bubble, message) {
  if (message.role === 'assistant' && message.status === 'pending' && !message.text) {
    bubble.innerHTML = '<span class="typing-dots" aria-label="답을 쓰는 중"><i></i><i></i><i></i></span>';
    return;
  }
  if (message.role === 'assistant') bubble.innerHTML = renderMarkdown(message.text);
  else bubble.textContent = message.text;
  if (message.status === 'error') {
    const note = el('div', 'bubble-error');
    // 이번에 받은 실패 이유(사용 한도 등)가 있으면 그것을, 없으면(다시 연 화면) 일반 문구
    note.textContent = message.note || (message.text ? '답이 중간에 끊겼어요.' : '답을 받지 못했어요. 다시 보내 주세요.');
    bubble.append(note);
  }
}

// 첨부 파일은 주소로 이동하지 않고 받아서 넘김 (아이폰 홈 화면 앱은 파일 화면에서 돌아올 길이 없음, open-file.js)
const openFile = createFileOpener({sheet: document.getElementById('file-sheet'), toast});
const opensFile = (link, file) => link.addEventListener('click', event => { event.preventDefault(); openFile({url: file.url, name: file.name, mime: file.mime}); });
// 사진: 아이폰은 같은 문제라 받아서 넘기고, 그 밖의 기기는 새 창으로 봄
const opensPhoto = (link, photo) => { if (isApple()) opensFile(link, photo); };

function attachmentItems(message) {
  const items = [];
  const photos = message.files.filter(f => isImage(f.mime));
  if (photos.length) {
    const grid = el('div', `msg-photos${photos.length === 1 ? ' single' : ''}`);
    grid.style.setProperty('--cols', String(Math.min(3, photos.length)));
    for (const photo of photos) {
      const link = el('a');
      link.href = photo.url;
      link.target = '_blank';
      link.rel = 'noopener';
      opensPhoto(link, photo);
      const img = el('img');
      img.src = photo.url;
      img.alt = photo.name;
      img.loading = 'lazy';
      img.addEventListener('load', () => keepBottomIfNear());
      link.append(img);
      grid.append(link);
    }
    items.push(grid);
  }
  for (const file of message.files.filter(f => !isImage(f.mime))) {
    const card = el('a', 'msg-file', `${FILE_ICON}<span><strong></strong><small></small></span>`);
    card.href = file.url;
    opensFile(card, file);
    card.querySelector('strong').textContent = file.name;
    card.querySelector('small').textContent = sizeText(file.size);
    items.push(card);
  }
  return items;
}

const bubbles = new Map(); // 글 id → 말풍선 (답이 오는 동안 그 말풍선만 고침)

function renderMessage(message, {first, last}) {
  const row = el('div', `msg ${message.role === 'user' ? 'me' : 'them'}${first ? ' first' : ''}`);
  const main = el('div', 'msg-main');
  if (message.role === 'assistant') {
    row.append(first ? avatar() : el('span', 'msg-spacer'));
    if (first) {
      const name = el('div', 'msg-name');
      name.textContent = '하루';
      main.append(name);
    }
  }
  const items = attachmentItems(message);
  if (message.text || message.role === 'assistant' || !items.length) {
    const bubble = el('div', 'bubble');
    bubble.dataset.id = message.id;
    fillBubble(bubble, message);
    bubbles.set(message.id, bubble);
    items.push(bubble);
  }
  if (first) items[0].classList.add('tail');
  items.forEach((item, index) => {
    const line = el('div', 'msg-row');
    line.append(item);
    if (last && index === items.length - 1 && message.status !== 'pending') {
      const time = el('time');
      time.dateTime = new Date(message.createdAt).toISOString();
      time.textContent = timeText(message.createdAt);
      line.append(time);
    }
    main.append(line);
  });
  row.append(main);
  return row;
}

function render() {
  if (state.exploring) return; // 둘러보기를 보는 중엔 대화를 그리지 않음
  bubbles.clear();
  const nodes = [];
  if (state.hasMore) {
    const more = el('button', 'pill-button chat-more');
    more.type = 'button';
    more.textContent = state.loadingOlder ? '불러오는 중…' : '이전 대화 더 보기';
    more.addEventListener('click', loadOlder);
    nodes.push(more);
  }
  const list = state.messages.length ? state.messages : [{
    id: 'hello', role: 'assistant', status: 'done', createdAt: Date.now(), files: [],
    text: '안녕하세요, **하루**예요. 대중교통·날씨처럼 앱에 있는 기능은 바로 찾아 드리고, 그 밖의 궁금한 건 웹에서 찾아 알려 드려요. 사진이나 파일을 보내도 돼요.',
  }];
  list.forEach((message, index) => {
    const before = list[index - 1];
    const after = list[index + 1];
    if (!before || dayKey(before.createdAt) !== dayKey(message.createdAt)) {
      const sep = el('div', 'day-sep');
      const label = el('span');
      label.textContent = dayText(message.createdAt);
      sep.append(label);
      nodes.push(sep);
    }
    const sameGroup = (a, b) => a && b && a.role === b.role && dayKey(a.createdAt) === dayKey(b.createdAt)
      && Math.floor(a.createdAt / GROUP_MS) === Math.floor(b.createdAt / GROUP_MS);
    nodes.push(renderMessage(message, {first: !sameGroup(before, message), last: !sameGroup(message, after)}));
  });
  const note = workNote();
  if (note) nodes.push(note);
  log.replaceChildren(...nodes);
  // 승인 카드는 대화의 마지막 글에 있는 것만 누를 수 있음 (그 뒤로 말이 오갔으면 지난 요청 — 서버도 거절)
  const lastId = list.at(-1)?.id;
  for (const button of log.querySelectorAll('.approve-card button')) button.disabled = button.closest('[data-id]')?.dataset.id !== lastId;
  highlightSearch();
}

// 뒤 작업이 도는 동안 대화 맨 아래에 '작업하는 중' 표시 (움직이는 고리 + 지난 시간). 결과 글이 올라오면 사라짐.
// 시작 시각: 하루의 '작업을 시작하고 끝나면…' 답이 보이면 그 시각, 없으면 이 화면이 처음 본 때
let workSeen = 0;
let workClock;
function workTime(since) {
  const seconds = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return seconds < 60 ? `${seconds}초째` : `${Math.floor(seconds / 60)}분 ${seconds % 60}초째`;
}
function workNote() {
  clearInterval(workClock);
  if (!state.working) { workSeen = 0; return null; }
  workSeen ||= Date.now();
  // 작업 카드: 작업마다 무슨 일인지·얼마나 됐는지·중지 단추 (목록을 아직 못 받았으면 '작업하는 중' 한 줄)
  const works = state.works.length ? state.works : [{id: '', task: '', startedAt: workSeen}];
  const box = el('div', 'work-cards');
  box.setAttribute('role', 'status');
  const times = [];
  works.forEach((work, index) => {
    const card = el('div', 'work-note');
    const body = el('div', 'work-body');
    const head = el('div', 'work-head');
    const label = el('span', 'work-label');
    label.textContent = index === 0 ? work.step || '작업하는 중' : '차례를 기다리는 중'; // 같은 계정의 작업은 한 번에 하나씩. step: 지금 하는 일(브라우저로 보는 중 등)
    const time = el('span', 'work-time');
    time.textContent = workTime(work.startedAt);
    times.push([time, work.startedAt]);
    head.append(label, time);
    body.append(head);
    if (work.task) {
      const task = el('p', 'work-task');
      task.textContent = work.task;
      body.append(task);
    }
    card.append(el('span', 'work-ring'), body);
    if (work.id) {
      const stop = el('button', 'work-stop');
      stop.type = 'button';
      stop.dataset.id = work.id;
      stop.textContent = '중지';
      card.append(stop);
    }
    box.append(card);
  });
  workClock = setInterval(() => {
    if (!box.isConnected) return clearInterval(workClock);
    for (const [time, since] of times) time.textContent = workTime(since);
  }, 1000);
  return box;
}

const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 120;
const toBottom = () => { log.scrollTop = log.scrollHeight; };
let stickToBottom = true;
log.addEventListener('scroll', () => {
  stickToBottom = nearBottom();
  if (log.scrollTop < 60) loadOlder();
}, {passive: true});
function keepBottomIfNear() { if (stickToBottom) toBottom(); }

// ── 대화 불러오기 ─────────────────────────
async function loadLatest() {
  const id = state.conversationId;
  if (!id) { state.working = 0; state.works = []; return; } // 새 대화: 불러올 글 없음
  const data = await (await api(`/api/hunbis/messages?${new URLSearchParams({conversation: id})}`)).json();
  if (id !== state.conversationId) return; // 그 사이 다른 대화로 바꿈
  // 이미 더 이전 대화를 불러왔으면 그 부분은 둡니다.
  const first = data.messages[0]?.createdAt;
  const older = first ? state.messages.filter(m => m.createdAt < first) : [];
  state.messages = [...older, ...data.messages];
  if (!older.length) state.hasMore = data.hasMore;
  state.working = data.working || 0;
  state.works = data.works || [];
}

async function loadOlder() {
  if (!state.hasMore || state.loadingOlder || !state.messages.length) return;
  state.loadingOlder = true;
  const id = state.conversationId;
  try {
    const data = await (await api(`/api/hunbis/messages?${new URLSearchParams({conversation: id, before: state.messages[0].createdAt})}`)).json();
    if (id !== state.conversationId) { state.loadingOlder = false; return; }
    const height = log.scrollHeight;
    state.messages = [...data.messages, ...state.messages];
    state.hasMore = data.hasMore;
    state.loadingOlder = false;
    render();
    log.scrollTop += log.scrollHeight - height; // 보던 자리 유지
  } catch (error) {
    state.loadingOlder = false;
    toast(error.message);
  }
}

// 다른 기기에서 보냈거나 화면을 닫았다 연 경우 '답하는 중'인 글이 있으면 답이 올 때까지 가끔 확인합니다.
let pollTimer;
function pollWhilePending() {
  clearTimeout(pollTimer);
  if (state.streaming || !(state.working || state.messages.some(m => m.status === 'pending'))) return;
  pollTimer = setTimeout(async () => {
    if (document.visibilityState === 'visible' && !state.streaming) {
      try {
        const wasNear = nearBottom();
        // 뒤 작업을 기다리는 동안은 오래 걸리니, 바뀐 것이 있을 때만 다시 그림 (글을 고르거나 읽는 중에 화면이 흔들리지 않게)
        const mark = () => { const last = state.messages.at(-1); return `${state.messages.length}:${last?.id}:${last?.status}:${last?.text.length}:${state.working}:${state.works.map(work => work.step || '').join('|')}`; };
        const before = mark();
        await loadLatest();
        if (mark() !== before) {
          render();
          if (wasNear) toBottom();
        }
      } catch { /* 다음에 다시 */ }
    }
    pollWhilePending();
  }, POLL_MS);
}

// 서버에 이 화면이 보이는지 알려 둠: 안 보일 때(다른 앱·다른 탭·화면 꺼짐) 답이 끝나면 휴대폰 알림이 와요.
// 화면이 사라지는 순간에도 보내지도록 sendBeacon (같은 사이트 요청이라 로그인 쿠키가 같이 감)
function reportPresence() {
  const body = new Blob([JSON.stringify({visible: document.visibilityState === 'visible'})], {type: 'application/json'});
  if (!navigator.sendBeacon?.('/api/hunbis/presence', body)) {
    fetch('/api/hunbis/presence', {method: 'POST', headers: {'Content-Type': 'application/json'}, body, keepalive: true}).catch(() => {});
  }
}
window.addEventListener('pagehide', () => navigator.sendBeacon?.('/api/hunbis/presence', new Blob(['{"visible":false}'], {type: 'application/json'})));

document.addEventListener('visibilitychange', () => {
  reportPresence();
  if (document.visibilityState !== 'visible' || state.streaming) return;
  refreshConversations();
  if (!state.conversationId) return;
  loadLatest().then(() => { const wasNear = nearBottom(); render(); if (wasNear) toBottom(); pollWhilePending(); }).catch(() => {});
});

// ── 첨부 ─────────────────────────
function mimeOf(file) {
  const type = (file.type || '').toLowerCase();
  const byName = FILE_TYPES[(file.name || '').split('.').pop().toLowerCase()];
  if (byName) return byName;
  if (type === 'text/x-markdown') return 'text/markdown';
  if (type && type !== 'application/octet-stream') return type;
  return FILE_TYPES[file.name.split('.').pop().toLowerCase()] || type;
}

// 큰 사진은 긴 변 2048px JPEG로 줄여서 보냅니다 (GIF는 움직임이 있어 그대로). 읽지 못하면 원본 그대로.
async function shrinkPhoto(file, mime) {
  if (mime === 'image/gif') return {blob: file, mime, name: file.name};
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 1.5 * 1024 * 1024 && ['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
      bitmap.close();
      return {blob: file, mime, name: file.name};
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob) throw new Error('줄이기 실패');
    return {blob, mime: 'image/jpeg', name: file.name.replace(/\.[^.]+$/, '') + '.jpg'};
  } catch {
    return {blob: file, mime, name: file.name};
  }
}

function renderTray() {
  tray.hidden = !state.attachments.length;
  tray.replaceChildren(...state.attachments.map(item => {
    const box = el('div', `attach-item${isImage(item.mime) ? '' : ' file'}${item.uploaded ? '' : ' uploading'}`);
    if (isImage(item.mime)) {
      const img = el('img');
      img.src = item.preview;
      img.alt = item.name;
      box.append(img);
    } else {
      box.innerHTML = '<strong></strong><small></small>';
      box.querySelector('strong').textContent = item.name;
      box.querySelector('small').textContent = sizeText(item.size);
    }
    const remove = el('button', 'attach-remove', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `${item.name} 빼기`);
    remove.addEventListener('click', () => {
      state.attachments = state.attachments.filter(a => a !== item);
      if (item.preview) URL.revokeObjectURL(item.preview);
      renderTray();
      updateSend();
    });
    box.append(remove);
    return box;
  }));
}

async function addFiles(files) {
  const room = MAX_FILES - state.attachments.length;
  if (files.length > room) toast(`첨부는 한 번에 ${MAX_FILES}개까지예요.`);
  for (const file of [...files].slice(0, Math.max(0, room))) {
    let mime = mimeOf(file);
    if (!isImage(mime) && !Object.values(FILE_TYPES).includes(mime)) {
      toast(`${file.name}: 사진, PDF·텍스트, 글·코드 파일, 문서(워드·엑셀·파워포인트·한글 등), zip만 보낼 수 있어요.`);
      continue;
    }
    let blob = file;
    let name = file.name || '파일';
    if (isImage(mime)) ({blob, mime, name} = await shrinkPhoto(file, mime));
    const item = {name, mime, size: blob.size, preview: isImage(mime) ? URL.createObjectURL(blob) : '', uploaded: null};
    state.attachments.push(item);
    renderTray();
    updateSend();
    upload(item, blob);
  }
}

async function upload(item, blob) {
  try {
    const response = await api(`/api/hunbis/upload?${new URLSearchParams({name: item.name})}`, {method: 'POST', headers: {'Content-Type': item.mime}, body: blob});
    item.uploaded = (await response.json()).file;
  } catch (error) {
    toast(`${item.name}: ${error.message}`);
    state.attachments = state.attachments.filter(a => a !== item);
  }
  renderTray();
  updateSend();
}

document.getElementById('attach').addEventListener('click', () => sheet.showModal());
document.getElementById('pick-photo').addEventListener('click', () => { sheet.close(); photoInput.click(); });
document.getElementById('pick-file').addEventListener('click', () => { sheet.close(); fileInput.click(); });
fileInput.accept = Object.keys(FILE_TYPES).map(ext => `.${ext}`).join(','); // 고를 수 있는 형식은 위 표 하나로
for (const picker of [photoInput, fileInput]) {
  picker.addEventListener('change', () => {
    addFiles(picker.files);
    picker.value = '';
  });
}

// 컴퓨터에서: 파일을 대화 화면에 끌어다 놓거나 입력칸에 붙여 넣으면 첨부 (시트가 열려 있을 때는 받지 않음)
const dropPage = document.querySelector('.chat-page');
const hasFiles = event => [...(event.dataTransfer?.types || [])].includes('Files');
let dragDepth = 0;
const dropOver = on => dropPage.classList.toggle('dropping', on);
dropPage.addEventListener('dragenter', event => {
  if (!hasFiles(event) || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  dragDepth += 1;
  dropOver(true);
});
dropPage.addEventListener('dragover', event => {
  if (!hasFiles(event) || document.querySelector('dialog[open]')) return;
  event.preventDefault(); // 이것이 없으면 브라우저가 놓은 파일을 열어 대화 화면을 떠남
  event.dataTransfer.dropEffect = 'copy';
});
dropPage.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropOver(false);
});
dropPage.addEventListener('drop', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  dropOver(false);
  if (!document.querySelector('dialog[open]')) addFiles(event.dataTransfer.files);
});
document.getElementById('composer').addEventListener('paste', event => {
  const files = event.clipboardData?.files;
  if (!files?.length) return; // 글만 붙여 넣을 때는 그대로
  event.preventDefault();
  addFiles(files);
});

// ── 보내기 ─────────────────────────
const uploading =() => state.attachments.some(a => !a.uploaded);
const voiceButton = document.getElementById('voice');
function updateSend() {
  const hasContent = input.value.trim() || state.attachments.length;
  sendButton.disabled = !hasContent || uploading() || state.streaming;
  // 입력칸이 비어 있으면 보내기 대신 마이크(음성 대화) — 음성을 못 쓰는 브라우저는 늘 보내기
  const showMic = voiceSupported && !hasContent;
  voiceButton.hidden = !showMic;
  sendButton.hidden = showMic;
  voiceButton.disabled = state.streaming;
}

function autosize() {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
}
input.addEventListener('input', () => { autosize(); updateSend(); });
// 보내기 버튼을 눌러도 입력칸 초점(키보드)을 유지합니다. 초점이 빠지면 탭 바가 다시 나타나 버튼이 밀려 누름이 빗나갑니다.
sendButton.addEventListener('mousedown', event => event.preventDefault());
// 컴퓨터에서는 Enter로 보내고 Shift+Enter로 줄바꿈, 아이폰에서는 카카오톡처럼 Enter가 줄바꿈
const touchDevice = matchMedia('(pointer: coarse)').matches;
input.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !touchDevice && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (sendButton.disabled) return;
  const result = await sendMessage({text: input.value.trim(), files: state.attachments.map(a => a.uploaded.id)});
  if (!result.sent) toast(result.error);
});

// 보내고 답을 끝까지 받습니다. 입력칸 보내기와 음성 대화가 같이 씀 → {sent, ok, text, error}
// voice: 음성 대화에서 보낸 말 (서버가 하루에게 소리로 읽을 짧은 답을 부탁)
async function sendMessage({text, files = [], voice = false}) {
  if (state.streaming) return {sent: false, ok: false, error: '하루가 답하는 중이에요. 답이 끝나면 다시 보내 주세요.'};
  const mine = view; // 답이 오는 사이 다른 대화로 바꾸면 이 화면엔 그리지 않음
  state.streaming = true;
  updateSend();
  let response;
  try {
    response = await api('/api/hunbis/send', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({conversation: state.conversationId, text, files, voice})});
  } catch (error) {
    state.streaming = false;
    updateSend();
    return {sent: false, ok: false, error: error.message};
  }
  if (!voice) {
    // 서버가 받았으니 입력칸을 비웁니다.
    input.value = '';
    autosize();
    for (const a of state.attachments) if (a.preview) URL.revokeObjectURL(a.preview);
    state.attachments = [];
    renderTray();
  }
  const result = await readReply(response, mine, {quiet: voice});
  state.streaming = false;
  updateSend();
  pollWhilePending();
  return {sent: true, ...result};
}

// ── 미리 깨우기: 글을 쓰기 시작하거나 음성 대화를 열면, 그동안 오픈클로가 준비하도록 (쉰 뒤 첫 답이 3초쯤 빨라짐) ──
// 서버가 최근에 쓴 비서는 건너뛰지만, 요청 자체도 아끼도록 1분에 한 번만.
let wokeAt = 0;
function wakeHunbis() {
  if (Date.now() - wokeAt < 60_000) return;
  wokeAt = Date.now();
  fetch('/api/hunbis/wake', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'}).catch(() => {});
}
input.addEventListener('focus', wakeHunbis);

// ── 음성 대화 (voice.js) ─────────────────────────
const voice = createVoice({
  sheet: document.getElementById('voice-sheet'),
  orb: document.getElementById('voice-orb'),
  status: document.getElementById('voice-status'),
  said: document.getElementById('voice-said'),
  endButton: document.getElementById('voice-end'),
  ask: text => sendMessage({text, voice: true}),
  wake: wakeHunbis,
  toast,
});
voiceButton.addEventListener('click', () => {
  if (state.streaming) { toast('하루가 답하는 중이에요. 답이 끝나면 다시 눌러 주세요.'); return; }
  input.blur();
  voice.start();
});
updateSend();

// 서버가 보내는 줄(NDJSON)을 읽으며 답을 그립니다. → {ok, text, error} (quiet: 오류를 토스트로 띄우지 않음, 음성 대화가 소리로 알림)
async function readReply(response, mine, {quiet = false} = {}) {
  let outcome = {ok: false, text: '', error: '답을 받지 못했어요. 대화 기록을 확인해 주세요.'};
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let reply = null;
  let fresh = false; // 이번에 새로 만들어진 대화인지 (제목이 곧 바뀜)
  const replace = message => {
    const index = state.messages.findIndex(m => m.id === message.id);
    if (index >= 0) state.messages[index] = message;
  };
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, {stream: true});
      let cut;
      while ((cut = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, cut).trim();
        buffer = buffer.slice(cut + 1);
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.type === 'start') {
          upsertConversation(event.conversation);
          if (mine !== view) continue;
          if (!state.conversationId) { state.conversationId = event.conversation.id; remember(); fresh = true; } // 새 대화가 만들어짐
          showTitle();
          reply = event.reply;
          state.messages.push(event.user, reply);
          render();
          toBottom();
          stickToBottom = true;
        } else if (event.type === 'delta' && reply && mine === view) {
          reply.text += event.text;
          const bubble = bubbles.get(reply.id);
          if (bubble) fillBubble(bubble, reply);
          keepBottomIfNear();
        } else if (event.type === 'working' && mine === view) {
          // 하루가 뒤 작업을 시작한 순간: 답이 끝나기를 기다리지 않고 작업하는 중 표시를 바로 띄움
          state.working = event.working || 0;
          state.works = event.works || [];
          render();
          keepBottomIfNear();
        } else if (event.type === 'done' || event.type === 'error') {
          outcome = event.type === 'done' ? {ok: true, text: event.reply.text, end: event.end === true} : {ok: false, text: '', error: event.error};
          if (event.type === 'error' && !quiet) toast(event.error);
          refreshConversations();
          // 새 대화는 첫 답 뒤에 하루가 제목을 다시 지음(서버 title.mjs, 몇 초 걸림) → 조금 뒤에 목록을 다시 받아 제목을 바꿔 보여 줌
          if (fresh && event.type === 'done') for (const wait of [6000, 15000]) setTimeout(refreshConversations, wait);
          if (mine !== view) continue;
          replace(event.type === 'error' ? {...event.reply, note: event.error} : event.reply);
          // 뒤에서 하는 작업이 있으면 '작업하는 중' 표시를 바로 띄우고(그리기 전에 넣어야 함), 결과 글이 올라올 때까지 가끔 다시 받음
          state.working = event.working || 0;
          state.works = event.works || [];
          render();
          keepBottomIfNear();
        }
      }
    }
  } catch {
    // 연결이 끊겨도 서버는 답을 받아 저장합니다. 다시 불러와 확인합니다.
    if (mine === view) try { await loadLatest(); render(); keepBottomIfNear(); } catch { /* 다음에 */ }
  }
  return outcome;
}

// ── 화면 높이: 아이폰 키보드가 올라오면 대화방을 키보드 위까지로 줄입니다 ─────
const root = document.documentElement;
// 아이폰은 아래쪽 입력칸을 누르면 키보드를 올리면서 화면 전체를 위로 밀고(문서를 스크롤), 크기가 바뀌었다는 알림은 다 올라온 뒤에야 줌.
// 그 알림을 받고서 대화방을 맞추면 화면이 밀렸다가 제자리로 튀어 '내려갔다 올라오는' 것처럼 보임(2026-12-11 사용자 지적, 폰에서 잰 값으로 확인).
// → 키보드가 올라왔을 때의 화면 높이를 이 기기에 기억해 두고, 입력칸을 누르는 순간(초점이 가기 전) 대화방을 그 높이로 먼저 줄임.
//   입력칸이 이미 키보드 위 자리에 있으니 아이폰이 화면을 밀지 않음. 키보드를 내릴 때는 바로 원래 높이로.
const KEYBOARD_KEY = 'haru-keyboard-height-v1'; // {[화면 너비x키보드 없을 때 높이]: 키보드 있을 때 높이} (이 기기에만)
const KEYBOARD_MIN_PX = 120;
const viewHeight = () => Math.round(window.visualViewport?.height ?? innerHeight);
// 키보드가 없을 때 보이는 높이 = 이 화면 방향에서 본 가장 큰 높이 (키보드가 오르내리는 중의 값에 흔들리지 않게)
let fullWidth = innerWidth;
let fullHeight = viewHeight();
const keyboardUp = () => fullHeight - viewHeight() > KEYBOARD_MIN_PX;
const keyboardSlot = () => `${fullWidth}x${fullHeight}`;
const keyboardHeights = () => { try { return JSON.parse(localStorage.getItem(KEYBOARD_KEY) || '{}') || {}; } catch { return {}; } };
function setBox(height, top) {
  root.style.setProperty('--vv-height', `${height}px`);
  root.style.setProperty('--vv-top', `${top}px`);
}
// 입력칸이 키보드와 같이 미끄러져 오르내리게: 대화방 높이를 잠깐 동안만 부드럽게 바꿈(hunbis.css html.kb-slide).
// 그동안은 아이폰이 뒤늦게 알려 주는 크기에 맞추지 않고(중간에 튀지 않게), 끝난 뒤 한 번 맞춤.
const KB_SLIDE_MS = 300;
const composerBox = document.querySelector('.composer');
let sliding = 0;
let tabbarSpace = 0; // 탭 바가 보일 때의 높이 (글 쓰는 중엔 숨겨서 0이 되므로 기억해 둠)
function slideBox(height, after = () => {}) {
  const token = ++sliding;
  root.classList.add('kb-slide');
  document.body.classList.add('kb-moving'); // 탭 바는 제자리에: 키보드가 올라오며 덮고, 내려가며 드러냄 (입력칸이 다 내려온 순간 이미 보여 있게)
  setBox(height, 0);
  const until = performance.now() + KB_SLIDE_MS + 40;
  const follow = () => { if (token !== sliding) return; keepBottomIfNear(); if (performance.now() < until) requestAnimationFrame(follow); };
  follow();
  setTimeout(() => {
    if (token !== sliding) return;
    sliding = 0;
    root.classList.remove('kb-slide');
    after();
    document.body.classList.remove('kb-moving');
  }, KB_SLIDE_MS + 40);
}
function fitViewport() {
  const view = window.visualViewport;
  const height = viewHeight();
  if (innerWidth !== fullWidth) { fullWidth = innerWidth; fullHeight = height; } // 화면을 돌림
  else if (height > fullHeight) fullHeight = height;
  if (document.activeElement === input && keyboardUp()) {
    const known = keyboardHeights();
    if (known[keyboardSlot()] !== height) { known[keyboardSlot()] = height; try { localStorage.setItem(KEYBOARD_KEY, JSON.stringify(known)); } catch { /* 저장 못 해도 동작 */ } }
  }
  if (sliding) return; // 미끄러지는 중: 끝난 뒤에 맞춤
  setBox(view ? view.height : innerHeight, view ? view.offsetTop : 0);
  keepBottomIfNear();
}
// 입력칸을 눌렀다 떼는 순간: 기억해 둔 키보드 높이가 있으면 대화방을 먼저 줄이고 직접 초점을 줌.
// (누를 때 미리 줄이면 입력칸이 손가락 밑에서 달아나 눌림이 안 들어가 키보드가 안 올라옴 — 2026-12-11.
//  아이폰은 손을 떼는 순간의 focus()에는 키보드를 올려 줌. preventScroll로 화면을 밀지도 않게)
// 키보드가 이미 올라와 있으면(글 고치려고 누름) 손대지 않음. 초점은 남았는데 키보드만 내려간 경우(완료를 누름·앱을 나갔다 옴)도 이 길로.
let tapStart = null;
input.addEventListener('touchstart', event => {
  const touch = event.touches[0];
  tapStart = event.touches.length === 1 && !keyboardUp() ? {x: touch.clientX, y: touch.clientY} : null;
}, {passive: true});
input.addEventListener('touchend', event => {
  const start = tapStart;
  tapStart = null;
  if (!start || keyboardUp() || input.disabled) return;
  const touch = event.changedTouches[0];
  if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 12) return; // 끌기는 누르기가 아님
  const expected = keyboardHeights()[keyboardSlot()];
  if (!expected || expected >= fullHeight) return; // 아직 높이를 모르면 예전 방식 그대로
  event.preventDefault(); // 브라우저가 뒤이어 스스로 초점을 주며 화면을 밀지 않게
  if (document.activeElement === input) input.blur(); // 초점만 남고 키보드가 내려간 상태: 다시 줘야 키보드가 올라옴
  // 탭 바를 숨기면 입력칸이 그만큼 내려가므로, 먼저 높이를 그만큼 줄여 입력칸을 제자리에 두고 거기서부터 미끄러져 올라가게 함
  const before = composerBox.getBoundingClientRect().top;
  document.body.classList.add('kb-moving');
  document.body.classList.add('typing');
  const dropped = composerBox.getBoundingClientRect().top - before;
  root.classList.remove('kb-slide');
  setBox(fullHeight - Math.max(0, dropped), 0);
  void composerBox.offsetHeight; // 여기까지는 바로 적용
  slideBox(expected, fitViewport);
  input.focus({preventScroll: true});
  if (document.activeElement !== input) { sliding = 0; root.classList.remove('kb-slide'); document.body.classList.remove('typing', 'kb-moving'); fitViewport(); }
});
window.visualViewport?.addEventListener('resize', fitViewport);
window.visualViewport?.addEventListener('scroll', fitViewport);
fitViewport();
input.addEventListener('focus', () => { document.body.classList.add('typing'); setTimeout(keepBottomIfNear, 300); });
// 키보드가 내려가는 동안 기다리지 않고 바로 원래 높이로 (위에서 초점을 다시 주려고 뗀 경우는 곧 초점이 돌아오니 건너뜀)
input.addEventListener('blur', () => setTimeout(() => {
  if (document.activeElement === input) return;
  const settle = () => {
    if (document.activeElement === input) return;
    if (tabbarSpace) root.style.setProperty('--tabbar-space', `${tabbarSpace}px`); // 탭 바 자리를 먼저 잡아 입력칸이 바닥으로 튀지 않게
    document.body.classList.remove('typing');
    setBox(fullHeight, 0);
  };
  // 키보드와 같이 미끄러져 내려감: 탭 바가 돌아올 자리 위까지 내린 뒤, 끝나면 탭 바를 다시 보임
  if (keyboardUp() && tabbarSpace) slideBox(fullHeight - tabbarSpace, settle);
  else settle();
}, 0));
const tabbar = document.getElementById('tabbar');
new ResizeObserver(() => {
  if (tabbar.offsetHeight) tabbarSpace = tabbar.offsetHeight;
  root.style.setProperty('--tabbar-space', `${tabbar.offsetHeight}px`);
}).observe(tabbar);

// ── 복사: 말풍선을 길게 누르면(컴퓨터는 오른쪽 클릭) 복사 시트 ─────────────────────────
// 아이폰에서 말풍선 글을 바로 길게 눌러 고르면 대화창 스크롤·탭 넘기기와 엉켜 잘 안 돼서, 카카오톡처럼 길게 누르면 시트를 엽니다.
// 시트에서 '전체 복사'하거나, 시트 안 글을 길게 눌러 원하는 부분만 골라 복사합니다.
const copySheet = document.getElementById('copy-sheet');
const copyBox = document.getElementById('copy-box');
const LONG_PRESS_MS = 450;

function openCopy(bubble) {
  const message = state.messages.find(m => m.id === bubble.dataset.id);
  if (!message?.text) return;
  const markdown = message.role === 'assistant';
  copyBox.classList.toggle('md', markdown);
  if (markdown) copyBox.innerHTML = renderMarkdown(message.text); // 꾸미기 기호(** 등) 없이 보이는 글 그대로
  else copyBox.textContent = message.text;
  copySheet.showModal();
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 클립보드 API가 막힌 경우: 시트의 글을 선택해 복사 명령
    const range = document.createRange();
    range.selectNodeContents(copyBox);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const ok = document.execCommand('copy');
    selection.removeAllRanges();
    return ok;
  }
}

document.getElementById('copy-all').addEventListener('click', async () => {
  const ok = await copyText(copyBox.innerText.trim());
  copySheet.close();
  toast(ok ? '복사했어요.' : '복사하지 못했어요. 글을 길게 눌러 직접 골라 주세요.');
});
document.getElementById('copy-close').addEventListener('click', () => copySheet.close());

// 누르고 있는 동안 시트를 엽니다. 그런데 아이폰은 그 길게 누르기를 이어받아 손가락 밑에 새로 나타난 글(시트 제목 등)을
// 선택해 버리므로, 손을 뗄 때까지(+잠깐) '잡는 중'으로 두고 시트 전체의 선택을 끄고 선택 시작·변경도 막습니다.
let press = null; // {bubble, x, y, timer, fired}
let holding = false;
function setHolding(on) {
  holding = on;
  copySheet.classList.toggle('holding', on);
  if (on) getSelection()?.removeAllRanges();
}
document.addEventListener('selectstart', event => { if (holding) event.preventDefault(); });
document.addEventListener('selectionchange', () => { if (holding && String(getSelection())) getSelection().removeAllRanges(); });
function endPress() {
  if (!press) return;
  clearTimeout(press.timer);
  press.bubble.classList.remove('pressed');
  if (press.fired) setTimeout(() => setHolding(false), 250); // 손을 뗀 직후 늦게 오는 선택까지 막음
  else press = null;
}
log.addEventListener('touchstart', event => {
  const bubble = event.target.closest('.bubble');
  if (!bubble || event.touches.length !== 1 || bubble.querySelector('.typing-dots')) return;
  const touch = event.touches[0];
  press = {bubble, x: touch.clientX, y: touch.clientY, fired: false};
  bubble.classList.add('pressed');
  press.timer = setTimeout(() => {
    press.fired = true;
    press.bubble.classList.remove('pressed');
    navigator.vibrate?.(10);
    setHolding(true);
    openCopy(press.bubble);
  }, LONG_PRESS_MS);
}, {passive: true});
log.addEventListener('touchmove', event => {
  const touch = event.touches[0];
  if (press && !press.fired && Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > 10) endPress();
}, {passive: true});
// 시트가 열린 뒤에도 손가락의 touchend는 처음 누른 말풍선(log 안)으로 옵니다.
log.addEventListener('touchend', endPress, {passive: true});
log.addEventListener('touchcancel', endPress, {passive: true});
log.addEventListener('scroll', () => { if (!press?.fired) endPress(); }, {passive: true});
copySheet.addEventListener('close', () => setHolding(false));
// 길게 누른 뒤 손을 떼면 생기는 클릭(링크 열기 등)은 막습니다.
log.addEventListener('click', event => {
  if (press?.fired) { event.preventDefault(); event.stopPropagation(); press = null; }
}, true);
// 사이트 로그인 단추(하루가 '[네이버 로그인]'이라고 적은 자리, markdown.js): 이 계정 전용 브라우저의 화면을 시트 안에 띄웁니다.
// 비밀번호는 그 화면에 직접 넣으므로 대화(하루)로 가지 않습니다. 화면 창 비밀번호는 주소 조각(#)으로만 넘깁니다.
const siteSheet = document.getElementById('site-sheet');
const siteFrame = document.getElementById('site-frame');
log.addEventListener('click', async event => {
  const button = event.target.closest('.site-login');
  if (!button || button.disabled) return;
  button.disabled = true;
  siteSheet.querySelector('h2').textContent = button.dataset.site ? button.textContent.replace(' 화면 열기', '') : '로그인';
  siteFrame.replaceChildren(Object.assign(document.createElement('p'), {className: 'site-wait', textContent: '브라우저를 켜는 중이에요. 20초쯤 걸려요…'}));
  siteSheet.showModal();
  try {
    const {view, password, host} = await (await postJson('/api/browser/open', button.dataset.site ? {site: button.dataset.site} : {})).json();
    if (!siteSheet.open) return;
    if (host) siteSheet.querySelector('h2').textContent = `로그인 · ${host}`; // 브라우저에 주소창이 없어 어느 사이트인지 여기서 보여 줌
    siteFrame.replaceChildren(Object.assign(document.createElement('iframe'), {title: '하루의 브라우저 화면', src: `${view}#password=${encodeURIComponent(password)}`}));
  } catch (error) {
    if (siteSheet.open) siteSheet.close();
    toast(error.message);
  } finally {
    button.disabled = false;
  }
});
siteSheet.addEventListener('close', () => siteFrame.replaceChildren()); // 닫으면 화면 연결도 끊음

// 작업 카드의 '중지': 그 작업을 멈춤(결과 글은 올라오지 않음). 이미 해 둔 일은 되돌려지지 않는다고 알려 줌
log.addEventListener('click', async event => {
  const button = event.target.closest('.work-stop');
  if (!button || button.disabled) return;
  button.disabled = true;
  try {
    const {works} = await (await postJson('/api/hunbis/work/stop', {id: button.dataset.id, conversationId: state.conversationId})).json();
    state.works = works || [];
    state.working = state.works.length;
    render();
    toast('작업을 멈췄어요. 이미 해 둔 일은 그대로 남아 있어요.');
  } catch (error) {
    button.disabled = false;
    toast(error.message);
  }
});
// 승인 카드(하루가 '[승인 요청]'이라고 적은 자리): '승인'은 서버에 기록한 뒤 그 말을 대신 보내 하루가 이어서 하게 함. 말로만 한 승인은 통하지 않음(서버가 단추 기록만 인정)
const APPROVE_TEXT = '승인했어요. 진행해 주세요.';
const DECLINE_TEXT = '진행하지 않을게요.';
log.addEventListener('click', async event => {
  const button = event.target.closest('.approve-yes, .approve-no');
  if (!button || button.disabled) return;
  if (state.streaming) return toast('하루의 답이 끝나면 다시 눌러 주세요.');
  const card = button.closest('.approve-card');
  const messageId = button.closest('[data-id]')?.dataset.id;
  for (const each of card.querySelectorAll('button')) each.disabled = true;
  try {
    if (button.classList.contains('approve-yes')) {
      await postJson('/api/hunbis/approve', {conversationId: state.conversationId, messageId});
      await sendMessage({text: APPROVE_TEXT});
    } else {
      await sendMessage({text: DECLINE_TEXT});
    }
  } catch (error) {
    for (const each of card.querySelectorAll('button')) each.disabled = false;
    toast(error.message);
  }
});
document.getElementById('site-close').addEventListener('click', () => siteSheet.close());
// 입력칸·단추: 폰에서는 브라우저 화면 안에서 자판이 안 올라와서, 여기 적은 글과 단추를 서버가 브라우저에 대신 넣음(/api/browser/type).
// 적은 글은 넣고 나면 바로 지움(아이디·비밀번호일 수 있음). '가리기'를 켜면 적는 글이 점으로 보임.
const siteText = document.getElementById('site-text');
const siteHide = document.getElementById('site-hide');
let siteBusy = false;
async function siteSend(body) {
  if (siteBusy) return false;
  siteBusy = true;
  try {
    await postJson('/api/browser/type', body);
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  } finally {
    siteBusy = false;
  }
}
document.getElementById('site-type').addEventListener('submit', async event => {
  event.preventDefault();
  const text = siteText.value;
  if (!text) return;
  if (await siteSend({text})) siteText.value = '';
});
siteHide.addEventListener('click', () => {
  const hidden = siteText.type !== 'password';
  siteText.type = hidden ? 'password' : 'text';
  siteHide.setAttribute('aria-pressed', String(hidden));
  siteHide.textContent = hidden ? '보이기' : '가리기';
});
let siteZoom = 0; // 크게·작게를 누른 만큼 (닫을 때 원래 크기로 — 하루가 일할 때는 보통 크기여야 화면 배치가 안 달라짐)
for (const key of siteSheet.querySelectorAll('.site-key[data-key]')) {
  key.addEventListener('click', async () => {
    const name = key.dataset.key;
    if (await siteSend({key: name})) siteZoom += name === 'bigger' ? 1 : name === 'smaller' ? -1 : 0;
  });
}
siteSheet.addEventListener('close', () => {
  siteText.value = '';
  if (siteZoom) { siteZoom = 0; siteSend({key: 'normal'}); }
});
// '로그인했어요': 시트를 닫고 그 말을 대신 보내 하루가 하던 일을 이어서 하게 함 (하루가 답하는 중이면 직접 말해 달라고 안내)
const SITE_DONE_TEXT = '로그인했어요. 이어서 진행해 주세요.';
document.getElementById('site-done').addEventListener('click', async () => {
  siteSheet.close();
  const result = await sendMessage({text: SITE_DONE_TEXT});
  if (!result.sent) toast('하루의 답이 끝나면 "로그인했어요"라고 말해 주세요.');
});
// 컴퓨터: 오른쪽 클릭 (글을 드래그해 고른 상태면 브라우저 기본 메뉴 그대로)
log.addEventListener('contextmenu', event => {
  const bubble = event.target.closest('.bubble');
  if (!bubble || matchMedia('(pointer: coarse)').matches || String(getSelection())) return;
  event.preventDefault();
  openCopy(bubble);
});

// ── 대화 검색 (돋보기) ─────────────────────────
// 서버에서 글자가 들어 있는 글을 찾아(최근 것부터) ↑로 더 이전, ↓로 더 최근 결과로 옮겨 다닙니다.
// 아직 안 불러온 이전 대화에 있으면 그곳까지 불러옵니다. 말풍선 안의 찾은 글자는 칠해 보여줍니다.
const head = document.querySelector('.chat-head');
const searchBar = document.getElementById('search-bar');
const searchInput = document.getElementById('search-input');
const searchCount = document.getElementById('search-count');
const searchOlder = document.getElementById('search-older');
const searchNewer = document.getElementById('search-newer');
const search = {query: '', results: [], index: -1};

function highlightSearch() {
  if (!search.query) return;
  const needle = search.query.toLowerCase();
  const currentId = search.results[search.index]?.id;
  for (const [id, bubble] of bubbles) {
    const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) if (walker.currentNode.nodeValue.toLowerCase().includes(needle)) texts.push(walker.currentNode);
    for (const node of texts) {
      const value = node.nodeValue;
      const lower = value.toLowerCase();
      const parts = document.createDocumentFragment();
      let from = 0;
      for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, from)) {
        parts.append(value.slice(from, at));
        const mark = el('mark', id === currentId ? 'current' : '');
        mark.textContent = value.slice(at, at + needle.length);
        parts.append(mark);
        from = at + needle.length;
      }
      parts.append(value.slice(from));
      node.replaceWith(parts);
    }
  }
}

function updateSearchBar() {
  const total = search.results.length;
  searchCount.textContent = !search.query ? '' : total ? `${search.index + 1}/${total}` : '0';
  searchOlder.disabled = search.index >= total - 1;
  searchNewer.disabled = search.index <= 0;
}

async function showResult(index) {
  const result = search.results[index];
  if (!result) return;
  search.index = index;
  updateSearchBar();
  // 그 글이 나올 때까지 이전 대화를 불러옵니다.
  for (let pages = 0; !state.messages.some(m => m.id === result.id) && state.hasMore && pages < 100; pages++) {
    const before = state.messages.length;
    await loadOlder();
    if (state.messages.length === before) break;
  }
  render();
  const target = log.querySelector('mark.current') || bubbles.get(result.id);
  target?.scrollIntoView({block: 'center'});
}

let searchTimer;
let searchSeq = 0;
async function runSearch() {
  const query = searchInput.value.trim();
  const seq = ++searchSeq;
  search.query = query;
  if (!query) {
    search.results = [];
    search.index = -1;
    updateSearchBar();
    render();
    return;
  }
  if (!state.conversationId) { search.results = []; search.index = -1; updateSearchBar(); render(); return; }
  try {
    const data = await (await api(`/api/hunbis/search?${new URLSearchParams({conversation: state.conversationId, q: query})}`)).json();
    if (seq !== searchSeq) return; // 그 사이 검색어가 바뀜
    search.results = data.results;
    search.index = -1;
    if (search.results.length) await showResult(0);
    else { updateSearchBar(); render(); }
  } catch (error) {
    toast(error.message);
  }
}

function openSearch() {
  head.hidden = true;
  searchBar.hidden = false;
  searchInput.focus();
}
function closeSearch() {
  searchBar.hidden = true;
  head.hidden = false;
  searchInput.value = '';
  search.query = '';
  search.results = [];
  search.index = -1;
  updateSearchBar();
  render();
}
document.getElementById('open-search').addEventListener('click', openSearch);
document.getElementById('search-close').addEventListener('click', closeSearch);
searchInput.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 300); });
searchBar.addEventListener('submit', event => { event.preventDefault(); clearTimeout(searchTimer); runSearch(); searchInput.blur(); });
searchInput.addEventListener('keydown', event => { if (event.key === 'Escape') closeSearch(); });
searchOlder.addEventListener('click', () => showResult(search.index + 1));
searchNewer.addEventListener('click', () => showResult(search.index - 1));

// ── 서랍 (작은 막대 3개): 주고받은 사진·파일·링크 ─────────────────────────
const drawerSheet = document.getElementById('drawer-sheet');
const drawerBody = document.getElementById('drawer-body');
const LINK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>';
let drawer = null;
const shortDay = ms => new Intl.DateTimeFormat('ko-KR', {year: 'numeric', month: 'long', day: 'numeric'}).format(ms);

function drawerRow({href, icon, hue, title, detail, file}) {
  const row = el('a', `drawer-row ${hue}`, `${icon}<span><strong></strong><small></small></span>`);
  row.href = href;
  if (file) opensFile(row, file);
  else { row.target = '_blank'; row.rel = 'noopener noreferrer'; }
  row.querySelector('strong').textContent = title;
  row.querySelector('small').textContent = detail;
  return row;
}

function renderDrawer() {
  const kind = drawerSheet.querySelector('input[name="drawer"]:checked').value;
  if (!drawer) {
    drawerBody.innerHTML = '<p class="drawer-empty">불러오는 중…</p>';
    return;
  }
  const items = drawer[kind];
  if (!items.length) {
    drawerBody.innerHTML = `<p class="drawer-empty">아직 주고받은 ${{photos: '사진이', files: '파일이', links: '링크가'}[kind]} 없어요.</p>`;
    return;
  }
  const nodes = [];
  if (kind === 'photos') {
    // 날짜별로 묶어 3칸 격자
    let grid;
    let day;
    for (const photo of items) {
      if (shortDay(photo.createdAt) !== day) {
        day = shortDay(photo.createdAt);
        const label = el('p', 'drawer-day');
        label.textContent = day;
        grid = el('div', 'drawer-photos');
        nodes.push(label, grid);
      }
      const link = el('a');
      link.href = photo.url;
      link.target = '_blank';
      link.rel = 'noopener';
      opensPhoto(link, photo);
      const img = el('img');
      img.src = photo.url;
      img.alt = photo.name;
      img.loading = 'lazy';
      link.append(img);
      grid.append(link);
    }
  } else {
    const list = el('div', 'drawer-list card');
    for (const item of items) {
      list.append(kind === 'files'
        ? drawerRow({href: item.url, icon: FILE_ICON, hue: 'hue-sky', title: item.name, detail: `${sizeText(item.size)} · ${shortDay(item.createdAt)}`, file: item})
        : drawerRow({href: item.url, icon: LINK_ICON, hue: 'hue-mint', title: item.title || item.url, detail: `${item.host} · ${shortDay(item.createdAt)}`}));
    }
    nodes.push(list);
  }
  drawerBody.replaceChildren(...nodes);
}

document.getElementById('open-drawer').addEventListener('click', async () => {
  drawer = null;
  renderDrawer();
  drawerSheet.showModal();
  try {
    drawer = state.conversationId
      ? await (await api(`/api/hunbis/drawer?${new URLSearchParams({conversation: state.conversationId})}`)).json()
      : {photos: [], files: [], links: []};
  } catch (error) {
    drawer = {photos: [], files: [], links: []};
    toast(error.message);
  }
  renderDrawer();
});
drawerSheet.addEventListener('change', renderDrawer);

// ── 대화방 설정 (톱니바퀴): 글자 크기 ─────────────────────────
// 대화방 설정 값은 계정에 저장합니다(prefs.js) → 그 계정의 모든 기기가 같음. 예전에 이 기기에만 두던 값은 처음 한 번 옮김.
migrateOldPrefs();
const FONT_SIZES = [13, 14, 15, 17, 19]; // px
const FONT_NAMES = ['아주 작게', '작게', '보통', '크게', '아주 크게'];
const settingsSheet = document.getElementById('settings-sheet');
const fontRange = document.getElementById('font-range');
const fontLabel = document.getElementById('font-label');

function readFontLevel() {
  const level = readPrefs().font;
  return Number.isInteger(level) && level >= 0 && level < FONT_SIZES.length ? level : 2;
}
function applyFont(level) {
  root.style.setProperty('--chat-font', `${FONT_SIZES[level]}px`);
  fontRange.value = String(level);
  fontLabel.textContent = FONT_NAMES[level];
}
applyFont(readFontLevel());
fontRange.addEventListener('input', () => {
  const level = Number(fontRange.value);
  applyFont(level);
  savePref('font', level);
  keepBottomIfNear();
});
// 음성 대화 답 소리 크기 (voice-volume.js): 다음에 읽는 답부터 적용
const volumeRange = document.getElementById('volume-range');
const volumeLabel = document.getElementById('volume-label');
function showVolume(level) {
  volumeRange.value = String(level);
  volumeLabel.textContent = VOLUME_NAMES[level];
}
showVolume(readVolumeLevel());
volumeRange.addEventListener('input', () => {
  const level = Number(volumeRange.value);
  showVolume(level);
  savePref('volume', level);
});
document.getElementById('open-settings').addEventListener('click', () => { closePanel(); showReplyNotify(); settingsSheet.showModal(); });

// 답 알림 (백그라운드 알림, /push.js): 앱을 닫거나 다른 화면에 있어도 답이 끝나면 이 기기로 알림. 설정 › 알림과 같은 스위치.
const replyNotify = document.getElementById('reply-notify');
const REPLY_NOTIFY_TEXT = {
  unsupported: '이 브라우저는 지원하지 않아요',
  'home-screen': '홈 화면에 추가한 하루 앱에서 켤 수 있어요',
  denied: '기기 설정에서 알림이 차단돼 있어요',
  on: '이 기기로 알려 드려요',
  off: '앱을 닫아 두어도 알려 드려요',
};
async function showReplyNotify() {
  const now = await pushState();
  replyNotify.checked = now === 'on';
  replyNotify.disabled = now === 'unsupported';
  document.getElementById('reply-notify-state').textContent = REPLY_NOTIFY_TEXT[now];
}
replyNotify.addEventListener('change', async () => {
  replyNotify.disabled = true;
  try {
    if (replyNotify.checked) { await enablePush(); toast('답 알림을 켰어요.'); } else await disablePush();
  } catch (error) {
    toast(error.message);
  }
  replyNotify.disabled = false;
  showReplyNotify();
});
document.getElementById('settings-done').addEventListener('click', () => settingsSheet.close());
// 음성 대화 설정: 하루 목소리(읽어 주는 목소리 인준·선희·현수) 고르기·들어 보기. 계정에 저장 → 그 계정의 모든 기기.
const voiceChoices = document.getElementById('voice-choices');
const voiceLabel = document.getElementById('voice-label');
const voicePick = document.getElementById('voice-pick');
const voicePickNote = document.getElementById('voice-pick-note');
const PLAY_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>';
let samplePlayer = null; // 들어 보는 중인 소리
let sampleButton = null;
function stopSample() {
  samplePlayer?.pause();
  samplePlayer = null;
  if (sampleButton) { sampleButton.classList.remove('playing'); sampleButton.innerHTML = PLAY_ICON; }
  sampleButton = null;
}
function playSample(src, button) {
  const same = sampleButton === button;
  stopSample();
  if (same) return; // 다시 누르면 멈춤
  const player = new Audio(src);
  samplePlayer = player;
  sampleButton = button;
  button.classList.add('playing');
  button.innerHTML = STOP_ICON;
  player.addEventListener('ended', () => { if (samplePlayer === player) stopSample(); });
  player.play().catch(() => { if (samplePlayer === player) { stopSample(); toast('이 목소리는 지금 들어 볼 수 없어요.'); } });
}
// 고르는 줄 하나: {name, detail?, sample?(들어 보기 주소), checked, pick()}
function voiceRow({name, detail, sample, checked, pick}) {
  const row = el('div', 'voice-choice');
  const label = el('label');
  const radio = el('input');
  radio.type = 'radio';
  radio.name = 'voice-choice';
  radio.checked = checked;
  const text = el('span');
  text.textContent = name;
  label.append(radio, text);
  if (detail) {
    const small = el('small');
    small.textContent = detail;
    label.append(small);
  }
  radio.addEventListener('change', () => { voiceLabel.textContent = name; pick(); });
  row.append(label);
  if (sample) {
    const listen = el('button', 'icon-button small', PLAY_ICON);
    listen.type = 'button';
    listen.setAttribute('aria-label', `${name} 목소리 들어 보기`);
    listen.addEventListener('click', () => playSample(sample, listen));
    row.append(listen);
  }
  if (checked) voiceLabel.textContent = name;
  return row;
}
let speechChoice = null; // 읽어 주는 목소리: {choose, voices, selected}
function showVoicePick() {
  stopSample();
  voiceChoices.replaceChildren();
  voiceLabel.textContent = '';
  if (!speechChoice?.choose) { voicePick.hidden = true; return; }
  for (const voice of speechChoice.voices) {
    voiceChoices.append(voiceRow({
      name: voice.name, detail: voice.detail, checked: voice.id === speechChoice.selected,
      sample: `/api/hunbis/speech/sample?${new URLSearchParams({voice: voice.id})}`,
      pick: async () => {
        const before = speechChoice.selected;
        speechChoice.selected = voice.id;
        try {
          await postJson('/api/hunbis/speech/voice', {voice: voice.id});
        } catch {
          speechChoice.selected = before;
          toast('목소리를 저장하지 못했어요.');
          showVoicePick();
        }
      },
    }));
  }
  voicePickNote.textContent = '음성 대화 답을 읽어 주는 목소리예요. 내 계정의 모든 기기에 적용돼요. ▶를 누르면 들어 볼 수 있어요.';
  voicePick.hidden = false;
}
api('/api/hunbis/speech/voices').then(response => response.json()).then(info => { speechChoice = info; showVoicePick(); }).catch(() => { /* 못 받으면 고르기 없이 기본 목소리 */ });
settingsSheet.addEventListener('close', stopSample);

// ── 대화 목록 (왼쪽 패널, GPT처럼) ─────────────────────────
// 탭을 처음 열면 새 대화로 시작합니다. 다만 30분 안에 이어지던 대화나 하루가 답하는 중인 대화가 있으면 그 대화를 엽니다.
// 다른 탭에 다녀오면 보던 대화로 돌아옵니다 (sessionStorage: 앱을 완전히 닫으면 지워짐).
const CONV_KEY = 'haru-hunbis-conversation';
const RESUME_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const panel = document.getElementById('panel');
const convList = document.getElementById('conv-list');
const chatTitle = document.getElementById('chat-title');
// ── 하루 비서 대화의 기억 목록 (보기·지우기) ─────────────────────────
const openMemory = document.getElementById('open-memory');
const memorySheet = document.getElementById('memory-sheet');
const memoryBody = document.getElementById('memory-body');
function renderMemory({memory, max}) {
  if (!memory.length) {
    memoryBody.innerHTML = '<p class="memory-empty">아직 기억해 둔 것이 없어요.<br>“앞으로 보고서는 항상 워드로 줘”처럼 말해 보세요.</p>';
    return;
  }
  const rows = memory.map(note => {
    const row = el('div', 'memory-row');
    const text = el('span', 'memory-text');
    text.textContent = note.text;
    const remove = el('button', 'memory-remove');
    remove.type = 'button';
    remove.textContent = '지우기';
    remove.addEventListener('click', async () => {
      try {
        renderMemory(await (await postJson('/api/hunbis/memory/delete', {number: note.number, text: note.text})).json());
      } catch (error) {
        toast(error.message);
        loadMemory();
      }
    });
    row.append(text, remove);
    return row;
  });
  const count = el('p', 'memory-count');
  count.textContent = `${memory.length} / ${max}`;
  memoryBody.replaceChildren(...rows, count);
}
async function loadMemory() {
  try { renderMemory(await (await api('/api/hunbis/memory')).json()); } catch (error) { toast(error.message); }
}
openMemory.addEventListener('click', () => {
  memoryBody.replaceChildren();
  memorySheet.showModal();
  loadMemory();
});

const convSheet = document.getElementById('conv-sheet');
const convName = document.getElementById('conv-name');
const convPin = document.getElementById('conv-pin');
const PIN_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15.5 3.5 20.5 8.5 18 9.6 14.9 12.7 15.6 17 14.2 18.4 10 14.2 5.4 18.8 4.2 19.8 5.2 18.6 9.8 14 5.6 9.8 7 8.4 11.3 9.1 14.4 6z"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
const PIN_MAX = 5; // 서버(core/hunbis/messenger.mjs PIN_MAX)와 같게 — 넘으면 서버도 거절
const pickButton = document.getElementById('panel-pick');
const pickBar = document.getElementById('pick-bar');
const pickCount = document.getElementById('pick-count');
const pickPin = document.getElementById('pick-pin');
const pickDelete = document.getElementById('pick-delete');
const pickSheet = document.getElementById('pick-sheet');
let picking = false; // 여러 대화 고르는 중
const picked = new Set(); // 고른 대화 id
const MORE_ICON ='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
let view = 0; // 대화를 바꿀 때마다 늘어남 (바꾸기 전에 시작한 답 그리기는 무시)

const currentConversation = () => state.conversations.find(c => c.id === state.conversationId) || null;
function showTitle() {
  chatTitle.textContent = state.exploring ? '둘러보기' : currentConversation()?.title || '새 대화';
  openMemory.hidden = !currentConversation()?.fixed; // 기억 버튼은 하루 비서 대화에서만
}
function remember() { try { sessionStorage.setItem(CONV_KEY, state.conversationId || 'new'); } catch { /* 저장 못 해도 지금 화면엔 그대로 */ } }

function upsertConversation(conversation) {
  state.conversations = [conversation, ...state.conversations.filter(c => c.id !== conversation.id)]
    .sort((a, b) => Boolean(b.fixed) - Boolean(a.fixed) || Boolean(b.pinned) - Boolean(a.pinned) || (a.pinned ? a.pinnedAt - b.pinnedAt : b.updatedAt - a.updatedAt)); // 하루 비서 → 고정한 대화(먼저 고정한 것부터) → 최근 것부터
  if (panel.open) renderPanel();
}

async function loadConversations() {
  state.conversations = (await (await api('/api/hunbis/conversations')).json()).conversations;
}
function refreshConversations() {
  loadConversations().then(() => { showTitle(); if (panel.open) renderPanel(); }).catch(() => {});
}

function startConversation() {
  const asked = new URLSearchParams(location.search).get('c');
  if (asked) {
    history.replaceState(null, '', location.pathname); // 새로 고침해도 다시 열리지 않게
    if (state.conversations.some(c => c.id === asked)) return asked;
  }
  let saved = null;
  try { saved = sessionStorage.getItem(CONV_KEY); } catch { /* 없음 */ }
  if (saved === 'new') return null;
  if (saved && state.conversations.some(c => c.id === saved)) return saved;
  const recent = state.conversations.reduce((best, c) => (!best || c.updatedAt > best.updatedAt ? c : best), null); // 고정 대화가 맨 위라 순서가 아니라 시각으로
  return recent && (recent.pending || Date.now() - recent.updatedAt < RESUME_MS) ? recent.id : null;
}

// ── 둘러보기: 하루가 해 줄 수 있는 업무 목록을 대화 자리에 대신 띄움 (대화 목록의 '둘러보기') ─────────────────
const COMPASS_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/></svg>';
function leaveExplore() {
  state.exploring = false;
  document.body.classList.remove('exploring');
}
async function openExplore() {
  const mine = ++view;
  clearTimeout(pollTimer);
  if (!searchBar.hidden) closeSearch();
  state.conversationId = null;
  state.messages = [];
  state.hasMore = false;
  state.exploring = true;
  document.body.classList.add('exploring');
  remember();
  showTitle();
  statusLine.textContent = '불러오는 중…';
  log.replaceChildren(statusLine);
  try {
    const {services} = await (await api('/api/hunbis/explore')).json();
    if (mine !== view) return;
    log.replaceChildren(exploreView(services, {
      // 예시: 새 대화 입력칸에 채움 (고쳐서 보낼 수 있게 바로 보내지는 않음)
      onExample: async text => { await openConversation(null); input.value = text; autosize(); updateSend(); input.focus(); },
      // 시작하기: 새 대화에서 하루에게 대신 말을 보냄 → 하루가 준비 상태를 보고 이어서 도움
      onStart: async service => { await openConversation(null); const result = await sendMessage({text: startText(service.name)}); if (!result.sent) toast(result.error); },
    }));
    log.scrollTop = 0;
  } catch (error) {
    if (mine === view) statusLine.textContent = error.message;
  }
}
function exploreRow() {
  const row = el('div', `conv-row explore-row${state.exploring ? ' current' : ''}${picking ? ' unpickable' : ''}`);
  const open = el('button', 'conv-open');
  open.type = 'button';
  open.disabled = picking;
  const title = el('span', 'conv-title');
  title.textContent = '둘러보기';
  open.append(el('span', 'conv-pin', COMPASS_ICON), title);
  open.addEventListener('click', () => { closePanel(); if (!state.exploring) openExplore(); });
  row.append(open);
  return row;
}

async function openConversation(id) {
  const mine = ++view;
  leaveExplore();
  clearTimeout(pollTimer);
  if (!searchBar.hidden) closeSearch();
  state.conversationId = id;
  state.messages = [];
  state.hasMore = false;
  state.loadingOlder = false;
  remember();
  showTitle();
  if (id) {
    statusLine.textContent = '대화를 불러오는 중…';
    log.replaceChildren(statusLine);
    try {
      await loadLatest();
    } catch (error) {
      if (mine !== view) return;
      if (error.status === 404) { // 다른 기기에서 지운 대화
        state.conversationId = null;
        remember();
        showTitle();
        refreshConversations();
      } else toast(error.message);
    }
    if (mine !== view) return;
  }
  render();
  toBottom();
  stickToBottom = true;
  pollWhilePending();
}

function groupLabel(ms) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = today.getTime();
  if (ms >= start) return '오늘';
  if (ms >= start - DAY_MS) return '어제';
  if (ms >= start - 7 * DAY_MS) return '지난 7일';
  if (ms >= start - 30 * DAY_MS) return '지난 30일';
  return new Intl.DateTimeFormat('ko-KR', {year: 'numeric', month: 'long'}).format(ms);
}

function renderPanel() {
  if (!state.conversations.length) {
    convList.innerHTML = '<p class="conv-empty">아직 지난 대화가 없어요.</p>';
    convList.prepend(exploreRow());
    showPicking();
    return;
  }
  const nodes = [];
  let label = '';
  for (const conversation of state.conversations) {
    const group = conversation.pinned ? '' : groupLabel(conversation.updatedAt); // 고정 대화(하루 비서)는 날짜 묶음 없이 맨 위
    if (group !== label) {
      label = group;
      const heading = el('p', 'conv-group');
      heading.textContent = group;
      nodes.push(heading);
    }
    const row = el('div', `conv-row${conversation.id === state.conversationId ? ' current' : ''}${conversation.pinned ? ' pinned' : ''}${conversation.fixed ? ' fixed' : ''}`);
    const open = el('button', 'conv-open');
    open.type = 'button';
    if (picking) { // 여러 개 고르기: 줄을 누르면 고르고 풀기 (하루 비서 대화는 못 고름)
      const title = el('span', 'conv-title');
      title.textContent = conversation.title || '새 대화';
      if (conversation.fixed) { row.classList.add('unpickable'); open.disabled = true; open.append(el('span', 'conv-pin', PIN_ICON), title); row.append(open); nodes.push(row); continue; }
      const on = picked.has(conversation.id);
      row.classList.toggle('picked', on);
      open.setAttribute('role', 'checkbox');
      open.setAttribute('aria-checked', String(on));
      open.append(el('span', 'conv-check', CHECK_ICON));
      if (conversation.pinned) open.append(el('span', 'conv-pin', PIN_ICON));
      open.append(title);
      open.addEventListener('click', () => { if (!picked.delete(conversation.id)) picked.add(conversation.id); renderPanel(); });
      row.append(open);
      nodes.push(row);
      continue;
    }
    const title = el('span', 'conv-title');
    title.textContent = conversation.title || '새 대화';
    if (conversation.pinned) open.append(el('span', 'conv-pin', PIN_ICON));
    open.append(title);
    if (conversation.pending) open.append(el('span', 'typing-dots conv-pending', '<i></i><i></i><i></i>'));
    if (conversation.id === state.conversationId) open.setAttribute('aria-current', 'true');
    open.addEventListener('click', () => {
      closePanel();
      if (conversation.id !== state.conversationId) openConversation(conversation.id);
    });
    if (conversation.fixed) { row.append(open); nodes.push(row); continue; } // 하루 비서 대화는 고정 풀기·이름 바꾸기·지우기가 없음
    const more = el('button', 'conv-more', MORE_ICON);
    more.type = 'button';
    more.setAttribute('aria-label', `${conversation.title} 고정·이름 바꾸기·지우기`);
    more.addEventListener('click', () => editConversation(conversation));
    row.addEventListener('contextmenu', event => { event.preventDefault(); editConversation(conversation); });
    row.append(open, more);
    nodes.push(row);
  }
  // 둘러보기는 하루 비서 대화 바로 아래 (하루 비서 대화가 없으면 맨 위)
  nodes.splice(nodes.findLastIndex(node => node.classList.contains('fixed')) + 1, 0, exploreRow());
  convList.replaceChildren(...nodes);
  showPicking();
}

// ── 여러 대화 고르기: 위의 '선택' → 줄을 눌러 고르고 → 아래에서 한 번에 고정·지우기 ─────────────────────────
function pickedList() {
  return state.conversations.filter(c => picked.has(c.id) && !c.fixed);
}
function showPicking() {
  const list = pickedList();
  pickButton.textContent = picking ? '완료' : '선택';
  pickButton.hidden = !picking && !state.conversations.some(c => !c.fixed);
  pickBar.hidden = !picking;
  document.getElementById('panel-new').hidden = picking;
  document.getElementById('open-settings').hidden = picking;
  pickCount.textContent = list.length ? `${list.length}개 고름` : '대화를 골라 주세요';
  pickPin.textContent = list.length && list.every(c => c.pinned) ? '고정 풀기' : '고정';
  pickPin.disabled = pickDelete.disabled = !list.length;
}
function setPicking(on) {
  picking = on;
  picked.clear();
  renderPanel();
}

// 왼쪽 패널 열기·닫기 (바깥 누르기·Esc·왼쪽으로 밀어 닫기는 공통 sidePanel)
const sidebar = sidePanel(panel);
panel.addEventListener('close', () => { if (picking) setPicking(false); }); // 패널을 닫으면 고르기도 끝
pickButton.addEventListener('click', () => setPicking(!picking));
pickPin.addEventListener('click', async () => {
  const list = pickedList();
  const unpin = list.every(c => c.pinned);
  const targets = unpin ? list : list.filter(c => !c.pinned);
  const pinnedNow = state.conversations.filter(c => c.pinned && !c.fixed).length;
  if (!unpin && pinnedNow + targets.length > PIN_MAX) { toast(`대화는 ${PIN_MAX}개까지 고정할 수 있어요.\n지금 ${pinnedNow}개가 고정돼 있어요.`); return; }
  pickPin.disabled = pickDelete.disabled = true;
  let done = 0;
  let failed = '';
  for (const target of targets) {
    try {
      const {conversation} = await (await postJson('/api/hunbis/conversation/pin', {id: target.id, pinned: !unpin})).json();
      upsertConversation(conversation);
      done += 1;
    } catch (error) { failed = error.message; break; }
  }
  setPicking(false);
  toast(failed ? failed.replace('. ', '.\n') : unpin ? `대화 ${done}개의 고정을 풀었어요.` : `대화 ${done}개를 맨 위에 고정했어요.`);
});
pickDelete.addEventListener('click', () => {
  const list = pickedList();
  if (!list.length) return;
  document.getElementById('pick-sheet-text').textContent = `고른 대화 ${list.length}개를 지울까요? 대화 내용·첨부와 하루의 이 대화 기억까지 지워지고, 되돌릴 수 없어요.`;
  pickSheet.showModal();
});
document.getElementById('pick-cancel').addEventListener('click', () => pickSheet.close());
document.getElementById('pick-confirm').addEventListener('click', async () => {
  pickSheet.close();
  const list = pickedList();
  let done = 0;
  let kept = 0;
  let gone = false; // 보고 있던 대화를 지움
  for (const target of list) {
    try {
      await postJson('/api/hunbis/conversation/delete', {id: target.id});
      state.conversations = state.conversations.filter(c => c.id !== target.id);
      if (target.id === state.conversationId) gone = true;
      done += 1;
    } catch (error) {
      if (error.status === 404) { state.conversations = state.conversations.filter(c => c.id !== target.id); done += 1; } // 다른 기기에서 이미 지움
      else kept += 1; // 답하는 중인 대화 등
    }
  }
  setPicking(false);
  if (gone) openConversation(null);
  toast(kept ? `대화 ${done}개를 지웠어요.\n${kept}개는 지우지 못했어요(하루가 답하는 중이면 답이 온 뒤에 지워 주세요).` : `대화 ${done}개를 지웠어요.`);
});
function openPanel() {
  renderPanel();
  sidebar.open();
  refreshConversations();
}
const closePanel = sidebar.close;
document.getElementById('open-panel').addEventListener('click', openPanel);

function newChat() {
  closePanel();
  if (state.conversationId || state.messages.length || state.exploring) openConversation(null);
  if (!touchDevice) input.focus();
}
document.getElementById('new-chat').addEventListener('click', newChat);
document.getElementById('panel-new').addEventListener('click', newChat);

// 대화 하나: 이름 바꾸기·지우기
let editing = null;
function editConversation(conversation) {
  editing = conversation;
  convName.value = conversation.title;
  convPin.textContent = conversation.pinned ? '고정 풀기' : '맨 위에 고정';
  convSheet.showModal();
}
const postJson = (path, body) => api(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
document.getElementById('conv-form').addEventListener('submit', async event => {
  event.preventDefault();
  const title = convName.value.trim();
  if (!title) { toast('대화 이름을 적어 주세요.'); return; }
  try {
    const {conversation} = await (await postJson('/api/hunbis/conversation/rename', {id: editing.id, title})).json();
    upsertConversation(conversation);
    showTitle();
    convSheet.close();
  } catch (error) {
    toast(error.message);
  }
});
convPin.addEventListener('click', async () => {
  try {
    const {conversation} = await (await postJson('/api/hunbis/conversation/pin', {id: editing.id, pinned: !editing.pinned})).json();
    upsertConversation(conversation);
    convSheet.close();
    renderPanel();
    toast(conversation.pinned ? '맨 위에 고정했어요.' : '고정을 풀었어요.');
  } catch (error) {
    convSheet.close(); // 5개 넘게 고정하려 할 때 등
    toast(error.message.replace('. ', '.\n')); // 두 문장은 한 줄씩 ('…고정할 수 있어요.' / '…다시 해 주세요.')
  }
});
document.getElementById('conv-delete').addEventListener('click', async () => {
  const target = editing;
  if (!confirm(`'${target.title}' 대화를 지울까요?\n대화 내용·첨부와 하루의 이 대화 기억까지 지워지고, 되돌릴 수 없어요.`)) return;
  try {
    await postJson('/api/hunbis/conversation/delete', {id: target.id});
    state.conversations = state.conversations.filter(c => c.id !== target.id);
    convSheet.close();
    renderPanel();
    if (target.id === state.conversationId) openConversation(null);
    toast('대화를 지웠어요.');
  } catch (error) {
    toast(error.message);
  }
});

// ── 시작 ─────────────────────────
try {
  await loadConversations();
  const askedVoice = new URLSearchParams(location.search).has('voice'); // 앱 바로가기 '음성 대화' (/hunbis/?voice)
  await openConversation(startConversation());
  reportPresence();
  if (askedVoice) {
    history.replaceState(null, '', location.pathname);
    if (voiceSupported) voice.open(); // 마이크는 사용자가 눌러야 켜져서, 시트만 열고 동그라미를 기다림
  }
} catch (error) {
  statusLine.textContent = error.status === 403 ? '하루를 쓸 권한이 없어요. 관리자에게 문의하세요.' : error.message;
  form.hidden = true;
}
