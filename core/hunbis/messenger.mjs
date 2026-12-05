import {createReadStream} from 'node:fs';
import {mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createAccountStore} from '../account-store.mjs';
import {HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';
import {createMessengerStore, TITLE_MAX, titleFrom} from '../messenger-store.mjs';
import {askHunbis, gatewaySettings, GatewayError} from './gateway.mjs';
import {agentIdFor, slugFor} from './names.mjs';

// 하루 메신저: 화면의 '훈비스' 탭(public/hunbis/)과 훈비스(오픈클로)의 대화. 모든 경로는 훈비스 권한이 있어야 합니다.
// 대화는 여러 개(GPT처럼 왼쪽 대화 목록)이고, 오픈클로도 대화마다 기억이 따로입니다(대화의 session 값).
//   GET  /api/hunbis/conversations      대화 목록 (최근 것부터)
//   POST /api/hunbis/conversation/rename {id, title}   이름 바꾸기
//   POST /api/hunbis/conversation/delete {id}          지우기 (글·첨부, 오픈클로 쪽 대화 기억까지)
//   GET  /api/hunbis/messages?conversation=&before=   한 대화의 기록 (최근 50개씩)
//   POST /api/hunbis/upload?name=       첨부 파일 올리기 (본문 = 파일 그대로, Content-Type = 파일 형식) → {file}
//   GET  /api/hunbis/file?id=           내가 올린 첨부 파일 보기
//   GET  /api/hunbis/search?q=&conversation=   한 대화 안에서 글 찾기 → {results: [{id, createdAt}]} (최근 것부터)
//   GET  /api/hunbis/drawer?conversation=       서랍: 그 대화에서 주고받은 사진·파일·링크 (최근 것부터)
//   POST /api/hunbis/send {conversation, text, files} 보내기 (conversation이 없으면 새 대화를 만듦, 제목은 첫 글 앞부분).
//        응답은 한 줄에 JSON 하나씩(NDJSON): {type:'start', conversation, user, reply} → {type:'delta', text}… → {type:'done', reply} 또는 {type:'error', error, reply}
// 답은 하루 서버가 끝까지 받아 DB에 저장합니다 (화면을 닫아도 다음에 열면 보임).

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const DEFAULT_UPLOADS_DIR = join(ROOT, 'data', 'uploads');

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif'];
export const FILE_TYPES = ['application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json'];
export const IMAGE_MAX = 10 * 1024 * 1024;
export const FILE_MAX = 5 * 1024 * 1024;
export const TEXT_MAX = 4000;
export const FILES_PER_MESSAGE = 8;
const SEND_TOTAL_MAX = 14 * 1024 * 1024; // 한 번에 보내는 첨부 합계 (오픈클로 요청 20MB 안쪽, base64로 늘어나는 양 고려)
const UNSENT_MAX = 20; // 올리고 아직 안 보낸 파일 최대 개수
const ORPHAN_MS = 24 * 60 * 60 * 1000;

const isImage = mime => IMAGE_TYPES.includes(mime);
const SEARCH_MAX = 100;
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
export function createMessengerRoutes({db, env = process.env, uploadsDir = env.HARU_UPLOADS_DIR || DEFAULT_UPLOADS_DIR, fetchImpl = fetch, now = Date.now, forgetSession = () => {}}) {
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
  const publicConversation = ({session, ...rest}) => rest; // 오픈클로 대화 이름은 화면에 안 보냄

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

  // 오픈클로에 보낼 내용: 글 + 사진(input_image) + 파일(input_file)
  async function buildContent(userId, text, files) {
    const content = [{type: 'input_text', text: text || '(첨부만 보냄)'}];
    for (const file of files) {
      const data = (await readFile(filePath(userId, file.id))).toString('base64');
      content.push(isImage(file.mime)
        ? {type: 'input_image', source: {type: 'base64', media_type: file.mime, data}}
        : {type: 'input_file', source: {type: 'base64', media_type: file.mime, data, filename: file.name}});
    }
    return content;
  }

  const routes = [
    {method: 'GET', path: '/api/hunbis/conversations', access, handle: ({account}) => {
      store.failStale(now());
      return {conversations: store.listConversations(account.id).map(publicConversation)};
    }},

    {method: 'POST', path: '/api/hunbis/conversation/rename', access, handle: ({body, account}) => {
      const conversation = conversationOf(account, body?.id);
      const title = typeof body?.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : '';
      if (!title) throw new ApiError(400, '대화 이름을 적어 주세요.');
      if (title.length > TITLE_MAX) throw new ApiError(400, `대화 이름은 ${TITLE_MAX}자까지예요.`);
      store.renameConversation(account.id, conversation.id, title);
      return {conversation: publicConversation(store.getConversation(account.id, conversation.id))};
    }},

    {method: 'POST', path: '/api/hunbis/conversation/delete', access, handle: async ({body, account}) => {
      const conversation = conversationOf(account, body?.id);
      if (store.pendingReply(account.id, now())?.conversationId === conversation.id) throw new ApiError(409, '훈비스가 이 대화에서 답하는 중이에요. 답이 온 뒤에 지워 주세요.');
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
      return {messages: messages.map(withUrls), hasMore};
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
      if (!isImage(mime) && !FILE_TYPES.includes(mime)) throw new ApiError(415, '사진(JPG·PNG·GIF·WebP·HEIC)이나 PDF·텍스트(txt·md·csv·json) 파일만 보낼 수 있어요.');
      if (store.unattachedCount(account.id) >= UNSENT_MAX) throw new ApiError(429, '보내지 않은 첨부가 너무 많아요. 먼저 보내거나 화면을 새로 열어 주세요.');
      const data = await readUpload(req, isImage(mime) ? IMAGE_MAX : FILE_MAX);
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

    {method: 'POST', path: '/api/hunbis/send', access, ownResponse: true, handle: async ({body, res, account}) => {
      const text = typeof body?.text === 'string' ? body.text.trim() : '';
      const ids = Array.isArray(body?.files) ? [...new Set(body.files.filter(id => typeof id === 'string'))] : [];
      if (!text && !ids.length) throw new ApiError(400, '보낼 내용을 적어 주세요.');
      if (text.length > TEXT_MAX) throw new ApiError(400, `글은 ${TEXT_MAX}자까지 보낼 수 있어요.`);
      if (ids.length > FILES_PER_MESSAGE) throw new ApiError(400, `첨부는 한 번에 ${FILES_PER_MESSAGE}개까지예요.`);
      if (store.pendingReply(account.id, now())) throw new ApiError(409, '훈비스가 아직 답하는 중이에요. 답이 오면 보내 주세요.');
      const files = store.pendingFiles(account.id, ids);
      if (files.length !== ids.length) throw new ApiError(400, '첨부 파일을 찾지 못했어요. 다시 골라 주세요.');
      if (files.reduce((sum, f) => sum + f.size, 0) > SEND_TOTAL_MAX) throw new ApiError(413, '첨부가 너무 커요. 나눠서 보내 주세요.');
      const existing = body?.conversation ? conversationOf(account, body.conversation) : null;

      const content = await buildContent(account.id, text, files);
      const conversation = existing || store.createConversation({userId: account.id, title: titleFrom(text, files), now: now()});
      const userMessage = store.addMessage({userId: account.id, conversationId: conversation.id, role: 'user', text, now: now()});
      store.attachFiles(userMessage.id, ids);
      const reply = store.addMessage({userId: account.id, conversationId: conversation.id, role: 'assistant', status: 'pending', now: now() + 1});
      accounts.audit({userId: account.id, via: 'messenger', action: 'chat', detail: {files: files.length}});

      res.writeHead(200, {'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
      // 화면이 닫혀도 답은 끝까지 받아 저장합니다 (끊긴 연결에는 쓰지 않음).
      const send = line => { if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(line) + '\n'); };
      send({type: 'start', conversation: publicConversation(store.getConversation(account.id, conversation.id)), user: withUrls(store.getMessage(account.id, userMessage.id)), reply: withUrls(reply)});
      let partial = '';
      try {
        const answer = await askHunbis({
          settings, agentId: agentIdFor(account.id), session: conversation.session, content, fetchImpl,
          onDelta: piece => { partial += piece; send({type: 'delta', text: piece}); },
        });
        store.finishMessage(reply.id, {text: answer, status: 'done'});
        send({type: 'done', reply: withUrls(store.getMessage(account.id, reply.id))});
      } catch (error) {
        store.finishMessage(reply.id, {text: partial, status: 'error'});
        const message = error instanceof GatewayError ? error.message : '훈비스가 지금 답하지 못했어요. 잠시 후 다시 시도하세요.';
        send({type: 'error', error: message, reply: withUrls(store.getMessage(account.id, reply.id))});
      }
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

  return {routes: routes.map(route => ({...route, core: true})), cleanup, store, removeUploads};
}
