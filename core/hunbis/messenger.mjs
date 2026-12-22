import {randomBytes} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createAccountStore} from '../account-store.mjs';
import {canUse, HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';
import {createMessengerStore, TITLE_MAX, titleFrom} from '../messenger-store.mjs';
import {askHunbis, gatewaySettings, GatewayError, wakeHunbis} from './gateway.mjs';
import {ROOM_SOURCE, ROOM_TITLE} from './memory.mjs';
import {agentIdFor, backIdFor, slugFor} from './names.mjs';
import {cleanTitle, titlePrompt, TITLE_SESSION_PREFIX} from './title.mjs';
import {plainText, splitEndMark, VOICE_HINT} from '../../public/hunbis/voice-rules.js';

export {plainText};

// 하루 메신저: 화면의 '하루' 탭(public/hunbis/)과 하루(오픈클로)의 대화. 모든 경로는 하루 권한이 있어야 합니다.
// 대화는 여러 개(GPT처럼 왼쪽 대화 목록)이고, 오픈클로도 대화마다 기억이 따로입니다(대화의 session 값).
//   GET  /api/hunbis/conversations      대화 목록 (최근 것부터)
//   POST /api/hunbis/conversation/rename {id, title}   이름 바꾸기
//   POST /api/hunbis/conversation/delete {id}          지우기 (글·첨부, 오픈클로 쪽 대화 기억까지)
//   GET  /api/hunbis/messages?conversation=&before=   한 대화의 기록 (최근 50개씩)
//   POST /api/hunbis/upload?name=       첨부 파일 올리기 (본문 = 파일 그대로, Content-Type = 파일 형식) → {file}
//   GET  /api/hunbis/file?id=           내가 올린 첨부 파일 보기
//   GET  /api/hunbis/search?q=&conversation=   한 대화 안에서 글 찾기 → {results: [{id, createdAt}]} (최근 것부터)
//   GET  /api/hunbis/drawer?conversation=       서랍: 그 대화에서 주고받은 사진·파일·링크 (최근 것부터)
//   POST /api/hunbis/send {conversation, text, files, voice} 보내기 (conversation이 없으면 새 대화를 만듦, 제목은 첫 글 앞부분, voice면 짧은 음성용 답).
//        응답은 한 줄에 JSON 하나씩(NDJSON): {type:'start', conversation, user, reply} → {type:'delta', text}… → {type:'done', reply} 또는 {type:'error', error, reply}
//   POST /api/hunbis/presence {visible}   하루 화면이 보이는지 (안 보일 때 답이 끝나면 휴대폰 알림)
//   뒤 작업(core/hunbis/work.mjs): messages 응답과 send의 done 줄에 working(이 대화에서 하는 중인 작업 수)이 붙음 → 화면이 결과가 올라올 때까지 가끔 다시 받음
//   POST /api/hunbis/wake                 미리 깨우기: 글을 쓰기 시작하거나 음성 대화를 열 때 (쉰 뒤 첫 답이 3초쯤 빨라짐, gateway.mjs wakeHunbis)
// 새 대화의 제목: 처음엔 첫 글 앞부분, 첫 답이 끝나면 뒤에서 하루가 알맞게 다시 지음(title.mjs, autoTitle일 때). 화면은 목록을 다시 받을 때 바뀐 제목을 봄.
// 답은 하루 서버가 끝까지 받아 DB에 저장합니다 (화면을 닫아도 다음에 열면 보임). 앱을 닫았거나 화면 밖이면 알림으로 알려 줍니다.

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const DEFAULT_UPLOADS_DIR = join(ROOT, 'data', 'uploads');

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif'];
export const FILE_TYPES = ['application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json', 'text/html'];
// 하루(모델)에게 보낼 때의 형식: HTML은 글 파일로 보냄(소스를 읽게). 내려받을 때는 원래 형식 그대로(파일 주소는 첨부로만 내려가고 보안 정책으로 실행 안 됨)
const modelType = mime => (mime === 'text/html' ? 'text/plain' : mime);
// 문서 파일(워드·엑셀·파워포인트·한글): 올릴 수는 있지만 모델이 바로 읽지 못하는 형식이라 하루에게는 '이런 파일이 왔다'는 안내만 보내고,
// 실제 파일은 뒤 작업을 시작할 때 일꾼의 작업 폴더로 넘겨 격리된 방 안의 프로그램으로 읽고 고칩니다(work.mjs).
export const DOC_TYPES = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '워드',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '엑셀',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '파워포인트',
  'application/x-hwp': '한글',
  'application/vnd.hancom.hwpx': '한글',
  'application/zip': '압축(zip)',
  'application/msword': '옛 워드(doc)', 'application/vnd.ms-excel': '옛 엑셀(xls)', 'application/vnd.ms-powerpoint': '옛 파워포인트(ppt)',
  'application/vnd.oasis.opendocument.text': '오픈오피스 문서', 'application/vnd.oasis.opendocument.spreadsheet': '오픈오피스 표', 'application/vnd.oasis.opendocument.presentation': '오픈오피스 발표',
  'application/rtf': '서식 있는 글(rtf)', 'application/epub+zip': '전자책(epub)', 'image/bmp': '그림(bmp)', 'image/tiff': '그림(tiff)',
};
export const isDoc = mime => Object.hasOwn(DOC_TYPES, mime);
export const DOC_MAX = 10 * 1024 * 1024;
export const docNote = file => `[첨부 파일: ${file.name} — ${DOC_TYPES[file.mime]} 파일이라 여기서는 내용이 보이지 않아요. 읽거나 요약하거나 고쳐야 하면 hunbis_work_start로 작업을 시작하세요(이 파일은 작업에 함께 넘어가요). 내용을 짐작해서 답하지 마세요.]`;
export const IMAGE_MAX = 10 * 1024 * 1024;
export const FILE_MAX = 5 * 1024 * 1024;
export const TEXT_MAX = 4000;
export const FILES_PER_MESSAGE = 8;
const SEND_TOTAL_MAX = 14 * 1024 * 1024; // 한 번에 보내는 첨부 합계 (오픈클로 요청 20MB 안쪽, base64로 늘어나는 양 고려)
const UNSENT_MAX = 20; // 올리고 아직 안 보낸 파일 최대 개수
const ORPHAN_MS = 24 * 60 * 60 * 1000;
const PRESENCE_MS = 10 * 60 * 1000; // 화면이 보인다는 알림이 이보다 오래되면 안 보는 것으로 봄
const NOTICE_MAX = 120; // 알림에 보일 답 앞부분 길이
export const FOLLOW_UP_MS = 5 * 60 * 1000; // 이 안에 한 앞 질문만 이어 묻기로 봄
export const WAKE_SKIP_MS = 3 * 60 * 1000; // 이 안에 쓴 비서는 아직 깨어 있으니 미리 깨우기를 건너뜀

// 알림용 글: 마크다운 기호를 걷어 낸 한 줄
const isImage = mime => IMAGE_TYPES.includes(mime);
const SEARCH_MAX = 100;
// 뒤에서 올린 글(브리핑·모니터링 결과)을 하루에게 넘길 때: 최근 몇 개, 하나에 몇 자, 모두 합쳐 몇 자까지
export const APART_SESSION_PREFIX = 'haru-bg-';
const APART_POSTS = 5;
const APART_EACH = 3000;
const APART_TOTAL = 8000;
export const APART_LEAD = '[하루가 뒤에서 올린 글] 아래는 예약된 일(브리핑·모니터링)의 결과로 하루가 이 대화에 올린 글이에요. 사용자는 화면에서 이 글을 봤지만 이 대화의 기억에는 없어서 하루 서버가 알려 드려요. 사용자가 이 글에 대해 물으면 하루 자신이 올린 글로 알고 답하세요.';
const stamp = at => new Date(at + 9 * 3600 * 1000).toISOString().slice(5, 16).replace('T', ' '); // 한국 시간 MM-DD HH:MM
const LINKS_MAX = 200;

// 글에서 링크 찾기: 마크다운 링크 [이름](주소)와 그냥 적힌 주소. 같은 주소는 최근 것 하나만.
export function findLinks(messages) {
  const seen = new Set();
  const links = [];
  for (const message of messages) {
    const found = [];
    const rest = message.text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, title, url) => { found.push({url, title}); return ' '; });
    for (const [url] of rest.matchAll(/https?:\/\/[^\s<>()（）"']+[^\s<>()（）"'.,!?;:。]/g)) found.push({url, title: ''});
    for (const link of found) {
      if (seen.has(link.url)) continue;
      seen.add(link.url);
      let host = '';
      try { host = new URL(link.url).hostname; } catch { continue; }
      links.push({...link, host, messageId: message.id, createdAt: message.createdAt});
      if (links.length >= LINKS_MAX) return links;
    }
  }
  return links;
}
const cleanName = name => String(name || '파일').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 120) || '파일';

// forgetSession(agentId, session): 지운 대화의 오픈클로 쪽 기억 지우기 (core/hunbis/forget-session.mjs, 서버가 넣어 줌)
// notify(userId, {title, body, url, tag}): 휴대폰 알림 보내기 (core/push.mjs의 notifyUser, 서버가 넣어 줌)
// prefetch: 미리 챙기기 (core/hunbis/prefetch.mjs의 createPrefetcher 결과, 서버가 넣어 줌). gather(account, text) → 질문 앞에 붙일 하루 앱 자료
export const PIN_MAX = 5; // 사용자가 고정할 수 있는 대화 수 (하루 비서 대화는 따로)

// 알림 제목의 앞말: 알림만 보고도 무엇을 해야 하는지 알게 — 사용자가 결정해야 하는 것(승인) · 막힌 것(로그인) · 못 끝낸 것 · 끝난 작업 · 보통 답
export function noticeLead(text, kind = '') {
  if (String(text).includes('[승인 요청]')) return '승인이 필요해요';
  if (String(text).includes('[로그인 화면 열기]')) return '로그인이 필요해요';
  if (kind === 'failed') return '끝내지 못했어요';
  if (kind === 'done') return '작업이 끝났어요';
  if (kind === 'watch') return '모니터링 알림';
  return '하루';
}

export function createMessengerRoutes({db, env = process.env, uploadsDir = env.HARU_UPLOADS_DIR || DEFAULT_UPLOADS_DIR, fetchImpl = fetch, now = Date.now, forgetSession = () => {}, memory = null, notify = null, prefetch = null, autoTitle = false, log = console.log}) {
  const store = createMessengerStore(db);
  const accounts = createAccountStore(db);
  const settings = gatewaySettings(env);
  const access = `feature:${HUNBIS}`;
  const fileDir = userId => join(uploadsDir, slugFor(userId));
  const filePath = (userId, id) => join(fileDir(userId), id);

  // 내 대화 찾기 (없거나 남의 대화면 404)
  function conversationOf(account, id) {
    const conversation = store.getConversation(account.id, id);
    if (!conversation) throw new ApiError(404, '대화를 찾지 못했어요. 목록에서 다시 골라 주세요.');
    return conversation;
  }
  // 화면에 보낼 대화 정보 (오픈클로 대화 이름은 안 보냄). pinned: 목록 맨 위 고정, fixed: 하루 비서 대화(고정을 풀거나 이름을 바꾸거나 지울 수 없음)
  const publicConversation = ({session, pinnedAt, ...rest}) => ({...rest, ...(rest.source === ROOM_SOURCE ? {pinned: true, fixed: true} : pinnedAt ? {pinned: true, pinnedAt} : {})});
  // 목록 순서: 하루 비서 대화 → 고정한 대화(먼저 고정한 것부터) → 나머지(최근 것부터)
  const pinOrder = list => [...list.filter(c => c.fixed), ...list.filter(c => c.pinned && !c.fixed).sort((a, b) => a.pinnedAt - b.pinnedAt), ...list.filter(c => !c.pinned)];

  // 하루 비서 대화: 계정마다 하나, 목록 맨 위에 고정되고 지워지지 않음. 사용자가 맡긴 일·지시를 한 대화에서 계속 이어 감 (기억은 memory.mjs)
  // 뒤 실행(브리핑·모니터링): 전용 비서에서 돌아 사용자와의 대화와 동시에 됨. 계정마다 한 번에 하나씩 차례로(도구 호출이 어느 뒤 실행의 것인지 하나로 정해지게)
  const backRuns = new Map(); // userId → 지금 도는 뒤 실행 {conversationId, readOnly} (core/hunbis/talk.mjs가 봄)
  const backLines = new Map(); // userId → 마지막 차례
  function inBackLine(userId, fn) {
    const mine = (backLines.get(userId) || Promise.resolve()).then(fn);
    const tail = mine.catch(() => {});
    backLines.set(userId, tail);
    tail.then(() => { if (backLines.get(userId) === tail) backLines.delete(userId); });
    return mine;
  }
  function ensureRoom(account) {
    const found = store.latestConversation(account.id, ROOM_SOURCE);
    if (found) return found;
    const made = store.createConversation({userId: account.id, title: ROOM_TITLE, source: ROOM_SOURCE, now: now()});
    store.renameConversation(account.id, made.id, ROOM_TITLE); // 제목 고정 (하루가 다시 짓지 않게)
    return made;
  }

  // 화면에 보낼 첨부 정보 (보는 주소 포함)
  const withUrls = message => ({...message, files: message.files.map(f => ({...f, url: `/api/hunbis/file?id=${encodeURIComponent(f.id)}`}))});

  async function readUpload(req, max) {
    if (req.headers['sec-fetch-site'] === 'cross-site') throw new ApiError(403, '같은 사이트에서 요청하세요.');
    const tooLarge = new ApiError(413, `파일이 너무 커요 (최대 ${Math.round(max / 1024 / 1024)}MB).`);
    if (Number(req.headers['content-length']) > max) throw tooLarge;
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > max) throw tooLarge;
      chunks.push(Buffer.from(chunk));
    }
    if (!size) throw new ApiError(400, '빈 파일이에요.');
    return Buffer.concat(chunks);
  }

  // 오픈클로에 보낼 내용: 글 + 사진(input_image) + 파일(input_file). hint: 하루에게만 보이는 앞머리 안내(시리 음성 대화 등, DB엔 저장 안 함)
  async function buildContent(userId, text, files, hint = '') {
    const content = [{type: 'input_text', text: (hint ? `${hint}\n\n` : '') + (text || '(첨부만 보냄)')}];
    for (const file of files) {
      if (isDoc(file.mime)) { content.push({type: 'input_text', text: docNote(file)}); continue; }
      const data = (await readFile(filePath(userId, file.id))).toString('base64');
      content.push(isImage(file.mime)
        ? {type: 'input_image', source: {type: 'base64', media_type: file.mime, data}}
        : {type: 'input_file', source: {type: 'base64', media_type: modelType(file.mime), data, filename: file.name}});
    }
    return content;
  }

  // 하루 화면이 지금 보이는지 (계정마다 마지막으로 받은 값, 서버 메모리)
  const presence = new Map();
  const isWatching = userId => {
    const seen = presence.get(userId);
    return Boolean(seen?.visible && now() - seen.at < PRESENCE_MS);
  };

  // 미리 깨우기: 비서마다 마지막으로 쓴 시각 (답하는 중이면 Infinity). 깨어 있는 비서를 깨우면 모델 호출까지 갈 수 있어서 건너뜀.
  const lastUsed = new Map();
  function wake(account) {
    // 기능 자료 미리 받기 (날씨 등, 모듈 캐시라 자주 불러도 외부 호출은 늘지 않음). 기다리지 않음.
    prefetch?.warm?.(account).catch(() => {});
    const agentId = agentIdFor(account.id);
    if (now() - (lastUsed.get(agentId) ?? -Infinity) < WAKE_SKIP_MS) return false;
    lastUsed.set(agentId, now());
    wakeHunbis({settings, agentId, fetchImpl});
    return true;
  }

  // 새 대화의 첫 답이 끝난 뒤: 하루에게 제목을 물어 바꿈. 기다리지 않고 뒤에서 돌고, 실패하면 첫 글 제목 그대로.
  // 대화와 다른 세션으로 물어 '답하는 중'(409)에 걸리지 않고, 끝나면 그 세션을 지움
  const titling = new Set(); // 테스트가 끝나기를 기다릴 수 있게
  function retitle(account, conversation, question, answer) {
    const agentId = agentIdFor(account.id);
    const session = `${TITLE_SESSION_PREFIX}${randomBytes(6).toString('hex')}`;
    const started = now();
    const work = askHunbis({settings, agentId, session, content: [{type: 'input_text', text: titlePrompt(question, answer)}], fetchImpl})
      .then(raw => {
        const title = cleanTitle(raw);
        const changed = Boolean(title) && store.setAutoTitle(account.id, conversation.id, title);
        log(`대화 제목: ${changed ? '바꿈' : '그대로'} ${now() - started}ms`); // 제목·내용은 안 남김
      })
      .catch(() => log('대화 제목: 못 지음(첫 글 제목 그대로)'))
      .finally(() => { titling.delete(work); forgetSession(agentId, session); });
    titling.add(work);
  }

  // 보내기 전 검사 → {text, files} (send와 시리가 같이 씀)
  // whileBusy: 하루가 다른 답을 하는 중이어도 됨 (뒤 실행)
  function checkSend(account, body, {whileBusy = false} = {}) {
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const ids = Array.isArray(body?.files) ? [...new Set(body.files.filter(id => typeof id === 'string'))] : [];
    if (!text && !ids.length) throw new ApiError(400, '보낼 내용을 적어 주세요.');
    if (text.length > TEXT_MAX) throw new ApiError(400, `글은 ${TEXT_MAX}자까지 보낼 수 있어요.`);
    if (ids.length > FILES_PER_MESSAGE) throw new ApiError(400, `첨부는 한 번에 ${FILES_PER_MESSAGE}개까지예요.`);
    if (!whileBusy && store.pendingReply(account.id, now())) throw new ApiError(409, '하루가 아직 답하는 중이에요. 답이 오면 보내 주세요.');
    const files = store.pendingFiles(account.id, ids);
    if (files.length !== ids.length) throw new ApiError(400, '첨부 파일을 찾지 못했어요. 다시 골라 주세요.');
    if (files.reduce((sum, f) => sum + f.size, 0) > SEND_TOTAL_MAX) throw new ApiError(413, '첨부가 너무 커요. 나눠서 보내 주세요.');
    return {text, files};
  }

  // 글을 저장하고(대화가 없으면 새로) 하루에게 물을 준비 → {conversation, user, reply, run(onDelta)}
  // run은 답을 끝까지 받아 저장하고 {ok, reply, error}를 돌려줍니다 (실패해도 던지지 않음).
  // 지금 답하는 중인 화면에 서버가 한 줄을 먼저 보내기 (답은 계정에서 한 번에 하나). 하루 도구가 불린 순간 정해진 말을 바로 보여 주려고 씀:
  // 뒤 작업을 시작하면 하루(모델)가 한 번 더 돌아 같은 말을 쓸 때까지 몇 초를 기다리지 않게(work.mjs). 답하는 중이 아니면 아무 일도 없음
  const speakers = new Map();
  const sayNow = (userId, line) => speakers.get(userId)?.(line);

  async function startChat({account, conversation: existing, text, files = [], source, hint = ''}) {
    // 하루 비서 대화면 그 대화의 안내와 기억해 둔 것을 앞머리에 (하루에게만 보임 — 대화가 압축돼도 잊지 않게 매번 붙임)
    // turnNote: 이번 말에 대해 서버가 확인한 사실(승인 요청 바로 다음의 "승인"이라는 말 — core/hunbis/work.mjs), 하루에게만 보임
    const note = existing ? apartNote(account.id, existing.id) : {text: '', until: 0};
    const lead = [hint, existing ? turnNote(account.id, existing.id, text) : '', memory && existing?.source === ROOM_SOURCE ? memory.hint(account.id) : '', note.text].filter(Boolean).join('\n\n');
    const content = await buildContent(account.id, text, files, lead);
    // 이어 묻기('오늘이랑 비교해줘', '부산은?')를 알아듣도록 같은 대화의 바로 앞 질문 (미리 챙기기가 씀)
    const before = existing ? store.listMessages(account.id, existing.id, {limit: 4}).messages.filter(m => m.role === 'user').at(-1) : null;
    const previous = before && now() - before.createdAt < FOLLOW_UP_MS ? before.text : '';
    const conversation = existing || store.createConversation({userId: account.id, title: titleFrom(text, files), source, now: now()});
    const userMessage = store.addMessage({userId: account.id, conversationId: conversation.id, role: 'user', text, now: now()});
    store.attachFiles(userMessage.id, files.map(f => f.id));
    const reply = store.addMessage({userId: account.id, conversationId: conversation.id, role: 'assistant', status: 'pending', now: now() + 1});
    accounts.audit({userId: account.id, via: source === 'siri' ? 'siri' : 'messenger', action: 'chat', detail: {files: files.length}});
    const run = async (onDelta = () => {}, onEvent = () => {}) => {
      let partial = '';
      let said = ''; // 답이 끝나기 전에 서버가 먼저 화면에 보낸 말 (sayNow)
      const agentId = agentIdFor(account.id);
      lastUsed.set(agentId, Infinity);
      speakers.set(account.id, line => {
        onEvent({type: 'working', working: workCount(account.id, conversation.id), works: workList(account.id, conversation.id)}); // 작업하는 중 표시도 지금 바로 (답이 끝나기를 기다리지 않음)
        if (partial || said) return;
        said = line;
        onDelta(line);
      });
      try {
        // 미리 챙기기: 질문과 관련된 하루 기능 자료를 먼저 받아 질문 앞에 붙임 (화면엔 글이 먼저 뜨고 '생각 중'인 동안 진행, 실패해도 그냥 보냄)
        const extra = prefetch && text ? await prefetch.gather(account, text, {previous}).catch(() => '') : '';
        if (extra) content[0] = {...content[0], text: [lead, extra, text].filter(Boolean).join('\n\n')}; // 안내 → 앱 자료 → 질문
        const answer = await askHunbis({
          settings, agentId, session: conversation.session, content, fetchImpl,
          onDelta: piece => { partial += piece; if (!said) onDelta(piece); }, // 먼저 보낸 말이 있으면 화면엔 겹쳐 보내지 않음(끝날 때 저장한 글로 바뀜)
        });
        // 음성 대화: 하루가 '대화를 마치려는 말'이라고 판단해 [대화 끝]을 붙였으면 떼고 end로 알림
        const {text: saved, end} = hint ? splitEndMark(answer || said) : {text: answer || said, end: false};
        store.finishMessage(reply.id, {text: saved, status: 'done'});
        if (note.until) store.clearApart(account.id, conversation.id, note.until);
        if (autoTitle && !existing) retitle(account, conversation, text, saved);
        // started: 이 답에서 뒤 작업을 시작함(sayNow로 시작 말을 먼저 보냄) → 이 답은 알림을 안 보냄(결과 글이 올라올 때 알림)
        return {ok: true, end, started: Boolean(said), reply: store.getMessage(account.id, reply.id)};
      } catch (error) {
        store.finishMessage(reply.id, {text: error.discardPartial ? '' : partial, status: 'error'});
        const message = error instanceof GatewayError ? error.message : '하루가 지금 답하지 못했어요. 잠시 후 다시 시도하세요.';
        return {ok: false, error: message, reply: store.getMessage(account.id, reply.id)};
      } finally {
        speakers.delete(account.id);
        lastUsed.set(agentId, now());
      }
    };
    return {conversation: store.getConversation(account.id, conversation.id), user: store.getMessage(account.id, userMessage.id), reply, run};
  }

  // 그 대화에서 사용자가 마지막으로 보낸 글의 첨부를 오픈클로에 보낼 내용으로 (뒤 작업이 '이 파일 고쳐 줘'를 할 수 있게, 없으면 빈 배열)
  async function attachedContent(userId, conversationId) {
    const last = store.listMessages(userId, conversationId, {limit: 4}).messages.filter(m => m.role === 'user').at(-1);
    const files = (last?.files ?? []).filter(file => !isDoc(file.mime));
    return files.length ? (await buildContent(userId, '', files)).slice(1) : [];
  }

  // 같은 글의 문서 파일(워드·엑셀·한글 등) 원본 → [{name, data}] (뒤 작업이 일꾼의 작업 폴더에 넣어 줌)
  async function attachedDocs(userId, conversationId) {
    const last = store.listMessages(userId, conversationId, {limit: 4}).messages.filter(m => m.role === 'user').at(-1);
    return Promise.all((last?.files ?? []).filter(file => isDoc(file.mime)).map(async file => ({name: file.name, data: await readFile(filePath(userId, file.id))})));
  }

  // 하는 중인 뒤 작업 수 (core/hunbis/work.mjs가 넣어 줌)
  let turnNote = () => '';
  const quietTalks = new Set();
  let workCount = () => 0;
  let workList = () => []; // 그 대화에서 하는 중인 작업들 [{id, task, startedAt}] (화면의 작업 카드)

  // 뒤에서 올린 글(브리핑·모니터링 결과)을 그 대화의 하루에게 넘길 앞머리. 그 글들은 따로 세션에서 만들어 대화의 세션(하루의 대화 기억)에는 없음
  // → 사용자가 그 대화에서 다음 말을 할 때 함께 넘겨 '아까 브리핑에서 말한 그 메일'을 알아듣게 함. 넘긴 뒤(답이 오면) 표시를 지움
  function apartNote(userId, conversationId) {
    const posts = store.apartMessages(userId, conversationId, APART_POSTS);
    if (!posts.length) return {text: '', until: 0};
    let room = APART_TOTAL;
    const parts = [];
    for (const post of posts.slice().reverse()) { // 최근 것부터 자리를 줌
      const body = post.text.length > APART_EACH ? `${post.text.slice(0, APART_EACH)}…(뒤는 줄임)` : post.text;
      if (body.length > room) break;
      room -= body.length;
      parts.unshift(`(${stamp(post.createdAt)}에 올린 글)\n${body}`);
    }
    return {text: parts.length ? `${APART_LEAD}\n\n${parts.join('\n\n')}` : '', until: posts.at(-1).createdAt};
  }

  // 하루 서버가 시켜서 하루가 먼저 말하기 (뒤 작업 결과 알리기, work.mjs). 사용자 글 없이 하루 글만 대화에 올림.
  // prompt를 하루에게 보내 받은 답을 올리고, prompt가 비었거나 하루가 답하지 못하면 fallback을 그대로 올림.
  // files [{name, mime, data}]: 그 글에 붙일 첨부(작업이 만든 파일). 형식·크기 검사는 부르는 쪽이 함.
  // 하루가 다른 답을 하는 중이면 ApiError(409) (부르는 쪽이 기다렸다 다시). 대화가 지워졌거나 하루 권한이 꺼졌으면 아무것도 안 하고 null.
  // append: 하루의 답 바로 아래에 그대로 붙일 글(긴 작업 결과 — 하루가 통째로 다시 쓰느라 몇 분 걸리지 않게, work.mjs)
  // head: 답 맨 위에 그대로 붙일 줄(무슨 결과인지). quiet: 알림을 보내지 않음(부르는 쪽이 따로 보냄). 돌려주는 asked = 하루가 실제로 답했는지
  // kind: 알림 제목에 쓰는 결과 종류 — 'done'(작업이 끝남) · 'failed'(끝내지 못함). 승인·로그인이 필요한 결과는 글의 표시를 보고 알림이 스스로 구분(noticeLead)
  // apart: 뒤 실행(브리핑·모니터링) — 아래 reportApart. 하루가 다른 답을 하는 중이어도 됨
  // readOnly(apart에서만): 이 차례에는 하루가 보는 도구만 쓸 수 있음(MCP가 막음 — 먼저 챙기기). skip(답): true면 글을 올리지 않고 지움(알릴 것이 없다는 답) → {skipped: true}
  async function report({apart = false, ...options}) {
    return apart ? inBackLine(options.account.id, () => reportApart(options)) : reportInTalk(options);
  }

  const talkFor = (userId, conversationId) => {
    const account = accounts.getAccount(userId);
    const conversation = account && account.status === 'active' && canUse(account, HUNBIS) ? store.getConversation(account.id, conversationId) : null;
    return {account, conversation};
  };

  // 뒤 실행: 뒤 실행 전용 비서(backIdFor)에게 한 번 쓰고 버리는 세션으로 묻고 결과 글만 그 대화에 올림.
  // - 대화의 기억(세션)에 묻는 글·도구 결과가 쌓이지 않음. 올린 글은 표시해 두었다가 사용자의 다음 말과 함께 하루에게 넘김(apartNote).
  // - 답하는 글을 미리 만들지 않으므로(끝난 뒤에 올림) 그동안에도 사용자는 하루와 대화할 수 있음.
  async function reportApart({account: given, conversationId, prompt, fallback, head = '', quiet = false, kind = '', readOnly = false, skip = null}) {
    if (!talkFor(given.id, conversationId).conversation) return null;
    let text = fallback;
    let asked = false;
    if (prompt) {
      const agentId = backIdFor(given.id);
      const session = `${APART_SESSION_PREFIX}${randomBytes(6).toString('hex')}`;
      const lead = memory && store.getConversation(given.id, conversationId).source === ROOM_SOURCE ? `${memory.hint(given.id)}\n\n` : '';
      backRuns.set(given.id, {conversationId, readOnly});
      try {
        const answer = (await askHunbis({settings, agentId, session, content: [{type: 'input_text', text: lead + prompt}], fetchImpl})).trim();
        asked = true;
        if (skip?.(answer)) return {ok: true, asked, skipped: true};
        text = head ? `${head}\n\n${answer}` : answer;
      } catch { /* 하루가 답하지 못하면 대신 올릴 글을 그대로 */ } finally {
        backRuns.delete(given.id);
        forgetSession(agentId, session); // 버리는 세션 (오픈클로 쪽에 대화로 남기지 않음)
      }
    }
    if (!String(text || '').trim()) return {ok: false, asked, skipped: true};
    const {account, conversation} = talkFor(given.id, conversationId); // 묻는 동안 대화가 지워졌거나 권한이 꺼졌을 수 있음
    if (!conversation) return null;
    const post = store.addMessage({userId: account.id, conversationId: conversation.id, role: 'assistant', text, now: now()});
    store.markApart(post.id);
    const result = {ok: true, asked, reply: store.getMessage(account.id, post.id)};
    // 화면을 보고 있어도 알림: 가만히 열어 둔 대화 화면은 새 글을 스스로 받아 오지 않음
    if (!quiet) notifyReply(account, conversation, result, `hunbis-work-${post.id}`, kind);
    return result;
  }

  async function reportInTalk({account: given, conversationId, prompt, fallback, files = [], append = '', head = '', quiet = false, kind = '', skip = null}) {
    const {account, conversation} = talkFor(given.id, conversationId);
    if (!conversation) return null;
    if (store.pendingReply(account.id, now())) throw new ApiError(409, '하루가 아직 답하는 중이에요.');
    const reply = store.addMessage({userId: account.id, conversationId: conversation.id, role: 'assistant', status: 'pending', now: now()});
    const agentId = agentIdFor(account.id);
    let text = fallback;
    let asked = false;
    let skipped = false;
    // 하루 비서 대화면 기억해 둔 것을 함께 (되풀이 작업·작업 결과도 사용자가 정한 방식대로)
    const lead = memory && conversation.source === ROOM_SOURCE ? `${memory.hint(account.id)}\n\n` : '';
    const note = apartNote(account.id, conversation.id); // 대화의 세션으로 가는 글이므로 그동안 뒤에서 올린 글도 함께 넘김
    if (prompt) {
      lastUsed.set(agentId, Infinity);
      try {
        text = await askHunbis({settings, agentId, session: conversation.session, content: [{type: 'input_text', text: lead + (note.text ? `${note.text}\n\n` : '') + prompt}], fetchImpl});
        asked = true;
        if (note.until) store.clearApart(account.id, conversation.id, note.until);
        skipped = Boolean(skip?.(text));
        if (head) text = `${head}\n\n${text.trim()}`;
        if (append) text = `${text.trim()}\n\n${append}`;
      } catch { /* 하루가 정리하지 못하면 결과 글을 그대로 */ } finally {
        lastUsed.set(agentId, now());
      }
    }
    // 올리지 않는 답(알릴 것이 없음) 또는 올릴 글이 없음(하루가 답하지 못했고 대신 올릴 글도 없음): 답하던 글을 지움
    if (skipped || (!String(text || '').trim() && !files.length)) {
      store.removeMessage(account.id, reply.id);
      return {ok: skipped, asked, skipped: true};
    }
    if (files.length) await mkdir(fileDir(account.id), {recursive: true});
    for (const file of files) {
      const saved = store.addFile({userId: account.id, name: cleanName(file.name), mime: file.mime, size: file.data.length, now: now()});
      await writeFile(filePath(account.id, saved.id), file.data);
      store.attachFiles(reply.id, [saved.id]);
    }
    store.finishMessage(reply.id, {text, status: 'done'});
    if (!asked) store.markApart(reply.id); // 하루가 답하지 못해 서버가 그대로 올린 글은 대화의 세션이 모름 → 사용자의 다음 말과 함께 넘김
    const result = {ok: true, asked, reply: store.getMessage(account.id, reply.id)};
    // 매번 울리도록 꼬리표에 시각을 넣음 (같은 꼬리표면 폰에 남은 지난 알림이 소리 없이 내용만 바뀜)
    if (!quiet && !isWatching(account.id)) notifyReply(account, conversation, result, `hunbis-work-${reply.id}`, kind);
    return result;
  }

  // 답이 끝났다는 휴대폰 알림 (알림을 켠 기기가 없으면 아무것도 안 함)
  // quietTalks: 개발 시험으로 보낸 대화(보낼 때 quiet: true) — 그 대화의 답·작업 결과는 휴대폰 알림을 안 보냄 (서버 메모리, 다시 켜면 잊음)
  function notifyReply(account, conversation, result, tag = `hunbis-${conversation.id}`, kind = '') {
    if (!notify || quietTalks.has(conversation.id)) return;
    if (result.started) return; // '작업을 시작하고 끝나면 알려드릴게요'에는 알림 없음 (사용자 결정 2026-12-15)
    const text = result.ok ? plainText(result.reply.text) : `답하지 못했어요: ${result.error}`;
    notify(account.id, {
      title: `${noticeLead(result.ok ? result.reply.text : '', kind)} · ${conversation.title}`.slice(0, 60),
      body: text.length > NOTICE_MAX ? `${text.slice(0, NOTICE_MAX - 1)}…` : text || '답이 왔어요.',
      url: `/hunbis/?c=${encodeURIComponent(conversation.id)}`,
      tag,
    }).catch(error => console.error(`답 알림 실패: ${error.message}`));
  }

  const routes = [
    {method: 'GET', path: '/api/hunbis/conversations', access, handle: ({account}) => {
      store.failStale(now());
      if (memory) ensureRoom(account);
      return {conversations: pinOrder(store.listConversations(account.id).map(publicConversation))};
    }},

    {method: 'POST', path: '/api/hunbis/conversation/rename', access, handle: ({body, account}) => {
      const conversation = conversationOf(account, body?.id);
      if (conversation.source === ROOM_SOURCE) throw new ApiError(400, '하루 비서 대화는 이름을 바꿀 수 없어요.');
      const title = typeof body?.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : '';
      if (!title) throw new ApiError(400, '대화 이름을 적어 주세요.');
      if (title.length > TITLE_MAX) throw new ApiError(400, `대화 이름은 ${TITLE_MAX}자까지예요.`);
      store.renameConversation(account.id, conversation.id, title);
      return {conversation: publicConversation(store.getConversation(account.id, conversation.id))};
    }},

    // 대화를 목록 맨 위에 고정·풀기 {id, pinned}
    {method: 'POST', path: '/api/hunbis/conversation/pin', access, handle: ({body, account}) => {
      const conversation = conversationOf(account, body?.id);
      if (conversation.source === ROOM_SOURCE) throw new ApiError(400, '하루 비서 대화는 언제나 고정돼 있어요.');
      const pin = body?.pinned === true;
      if (pin && !conversation.pinnedAt && store.pinnedCount(account.id) >= PIN_MAX) throw new ApiError(400, `대화는 ${PIN_MAX}개까지 고정할 수 있어요. 다른 대화의 고정을 풀고 다시 해 주세요.`);
      if (pin !== Boolean(conversation.pinnedAt)) store.setPinned(account.id, conversation.id, pin ? now() : null);
      return {conversation: publicConversation(store.getConversation(account.id, conversation.id))};
    }},

    {method: 'POST', path: '/api/hunbis/conversation/delete', access, handle: async ({body, account}) => {
      const conversation = conversationOf(account, body?.id);
      if (conversation.source === ROOM_SOURCE) throw new ApiError(400, '하루 비서 대화는 지울 수 없어요.');
      if (store.pendingReply(account.id, now())?.conversationId === conversation.id) throw new ApiError(409, '하루가 이 대화에서 답하는 중이에요. 답이 온 뒤에 지워 주세요.');
      const files = store.deleteConversation(account.id, conversation.id);
      for (const id of files) await rm(filePath(account.id, id), {force: true});
      accounts.audit({userId: account.id, via: 'messenger', action: 'chat.delete', detail: {messages: true, files: files.length}});
      forgetSession(agentIdFor(account.id), conversation.session);
      return {ok: true};
    }},

    {method: 'GET', path: '/api/hunbis/messages', access, handle: ({url, account}) => {
      store.failStale(now());
      const conversation = conversationOf(account, url.searchParams.get('conversation'));
      const before = Number(url.searchParams.get('before')) || null;
      const {messages, hasMore} = store.listMessages(account.id, conversation.id, {before});
      return {messages: messages.map(withUrls), hasMore, working: workCount(account.id, conversation.id), works: workList(account.id, conversation.id)};
    }},

    {method: 'GET', path: '/api/hunbis/search', access, handle: ({url, account}) => {
      const query = (url.searchParams.get('q') || '').trim();
      if (!query) return {results: []};
      if (query.length > SEARCH_MAX) throw new ApiError(400, `검색어는 ${SEARCH_MAX}자까지예요.`);
      const conversation = conversationOf(account, url.searchParams.get('conversation'));
      return {results: store.searchMessages(account.id, conversation.id, query)};
    }},

    {method: 'GET', path: '/api/hunbis/drawer', access, handle: ({url, account}) => {
      const conversation = conversationOf(account, url.searchParams.get('conversation'));
      const files = store.sentFiles(account.id, conversation.id).map(f => ({...f, url: `/api/hunbis/file?id=${encodeURIComponent(f.id)}`}));
      return {
        photos: files.filter(f => isImage(f.mime)),
        files: files.filter(f => !isImage(f.mime)),
        links: findLinks(store.recentTexts(account.id, conversation.id)),
      };
    }},

    {method: 'POST', path: '/api/hunbis/upload', access, rawBody: true, handle: async ({url, req, account}) => {
      const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!isImage(mime) && !FILE_TYPES.includes(mime) && !isDoc(mime)) throw new ApiError(415, '사진(JPG·PNG·GIF·WebP·HEIC), PDF·텍스트(txt·md·csv·json·html), 글·코드 파일, 워드·엑셀·파워포인트·한글 같은 문서, zip 파일만 보낼 수 있어요.');
      if (store.unattachedCount(account.id) >= UNSENT_MAX) throw new ApiError(429, '보내지 않은 첨부가 너무 많아요. 먼저 보내거나 화면을 새로 열어 주세요.');
      const data = await readUpload(req, isImage(mime) ? IMAGE_MAX : isDoc(mime) ? DOC_MAX : FILE_MAX);
      const file = store.addFile({userId: account.id, name: cleanName(url.searchParams.get('name')), mime, size: data.length, now: now()});
      await mkdir(fileDir(account.id), {recursive: true});
      await writeFile(filePath(account.id, file.id), data);
      return {file: {...file, url: `/api/hunbis/file?id=${encodeURIComponent(file.id)}`}};
    }},

    {method: 'GET', path: '/api/hunbis/file', access, ownResponse: true, handle: async ({url, res, account}) => {
      const file = store.getFile(account.id, url.searchParams.get('id') || '');
      const path = file && filePath(account.id, file.id);
      if (!file || !(await stat(path).catch(() => null))) throw new ApiError(404, '파일을 찾지 못했어요.');
      res.writeHead(200, {
        'Content-Type': file.mime,
        'Content-Length': file.size,
        'Cache-Control': 'private, max-age=604800, immutable', // 파일 id는 바뀌지 않음
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
        // 사진은 바로 보이고, 그 밖의 파일은 내려받기
        'Content-Disposition': `${isImage(file.mime) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      });
      await new Promise((resolve, reject) => createReadStream(path).on('error', reject).on('end', resolve).pipe(res));
    }},

    // 화면이 보이는지 알림 (하루 화면이 앞에 있으면 답 알림을 보내지 않음). navigator.sendBeacon으로도 옴.
    {method: 'POST', path: '/api/hunbis/presence', access, handle: ({body, account}) => {
      presence.set(account.id, {visible: body?.visible === true, at: now()});
      return {ok: true};
    }},

    {method: 'POST', path: '/api/hunbis/wake', access, handle: ({account}) => ({woke: wake(account)})},

    {method: 'POST', path: '/api/hunbis/send', access, ownResponse: true, handle: async ({body, res, account}) => {
      const {text, files} = checkSend(account, body);
      const existing = body?.conversation ? conversationOf(account, body.conversation) : null;
      // voice: 하루 탭 음성 대화에서 보낸 말 → 소리로 읽을 짧은 답을 부탁 (기록엔 사용자 말만)
      const chat = await startChat({account, conversation: existing, text, files, source: 'app', hint: body?.voice === true ? VOICE_HINT : ''});
      if (body?.quiet === true) quietTalks.add(chat.conversation.id); // 개발 시험: 이 대화는 알림 없이

      res.writeHead(200, {'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
      // 화면이 닫혀도 답은 끝까지 받아 저장합니다 (끊긴 연결에는 쓰지 않음).
      const send = line => { if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(line) + '\n'); };
      send({type: 'start', conversation: publicConversation(chat.conversation), user: withUrls(chat.user), reply: withUrls(chat.reply)});
      const result = await chat.run(piece => send({type: 'delta', text: piece}), send);
      if (result.ok) send({type: 'done', reply: withUrls(result.reply), end: result.end || undefined, working: workCount(account.id, chat.conversation.id) || undefined, works: workList(account.id, chat.conversation.id)});
      else send({type: 'error', error: result.error, reply: withUrls(result.reply)});
      // 앱을 닫았거나(연결 끊김) 다른 화면·다른 앱을 보는 중이면 휴대폰 알림
      if (res.destroyed || !isWatching(account.id)) notifyReply(account, chat.conversation, result);
      if (!res.writableEnded) res.end();
    }},
  ];

  // 올리고 보내지 않은 채 하루 지난 파일 정리 (서버가 주기적으로 부름)
  async function cleanup() {
    for (const {id, userId} of store.orphanFiles(now() - ORPHAN_MS)) {
      await rm(filePath(userId, id), {force: true});
      store.deleteFile(id);
    }
    store.failStale(now());
  }

  // 계정을 지운 뒤: 그 계정의 첨부 파일 폴더째 삭제 (DB 쪽은 store.removeUser가 계정 삭제와 같이 지움)
  const removeUploads = userId => rm(fileDir(userId), {recursive: true, force: true});

  return {routes: routes.map(route => ({...route, core: true})), cleanup, store, removeUploads, startChat, checkSend, notifyReply, wake, report, room: ensureRoom, backRun: userId => backRuns.get(userId) || null, sayNow, attachedContent, attachedDocs, setWorkCount: (fn, listFn) => { if (listFn) workList = listFn; workCount = fn; }, setTurnNote: fn => { turnNote = fn; }, titlesDone: () => Promise.all([...titling])};
}
