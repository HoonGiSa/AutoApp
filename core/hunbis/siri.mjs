import {createAccountStore} from '../account-store.mjs';
import {canUse, HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';
import {Reply} from '../reply.mjs';
import {plainText} from './messenger.mjs';

// 시리 단축어로 하루에게 묻기. 아이폰 '단축어' 앱이 받아쓴 말을 보내면 답을 글로 돌려주고, 단축어가 소리 내어 읽어 줍니다.
//   POST /api/hunbis/ask  {text}  → {answer, next, conversation}
//        시리 대화 모드: 단축어가 '받아쓰기 → 묻기 → 읽기'를 되풀이하다가 next가 'stop'이면 멈춥니다 (next: 'listen' | 'stop').
//        끝내는 말(그만·고마워 등)만 말하면 하루에게 묻지 않고 인사하고 멈춤. 오류·'준비 중'도 멈춤.
//        시리 대화에서는 하루에게 '소리로 읽을 답이니 짧게' 안내를 붙여 보냄(VOICE_HINT, 대화 기록엔 사용자 말만 저장).
//        인증: Authorization: Bearer haru_... (시리 전용 토큰, scopes ['siri']). 쿠키 로그인은 받지 않음.
//        답이 SIRI_WAIT_MS 안에 끝나지 않으면 '준비 중'이라고 먼저 돌려주고, 다 되면 휴대폰 알림으로 알려 줍니다.
//        시리로 이어서 물으면(SIRI_CONTINUE_MS 안) 같은 대화에 이어집니다. 대화는 앱의 대화 목록에도 보여요.
//   GET  /api/hunbis/siri/tokens         내 시리 토큰 목록 (원문 없이)
//   POST /api/hunbis/siri/token {name}   토큰 만들기 → {token} (원문은 이때 한 번만)
//   POST /api/hunbis/siri/revoke {id}    토큰 끊기

export const SIRI_SCOPE = 'siri';
export const SIRI_WAIT_MS = 45_000; // 단축어의 'URL 콘텐츠 가져오기'는 1분쯤 기다림
export const SIRI_CONTINUE_MS = 10 * 60 * 1000;
const TOKENS_MAX = 5;
export const LATER_ANSWER = '답을 준비하는 중이에요. 다 되면 알림으로 알려 드릴게요.';
export const BYE_ANSWER = '네, 필요하면 또 불러 주세요.';
export const REPEAT_ANSWER = '같은 말이 다시 들려서 여기서 멈출게요. 필요하면 또 불러 주세요.';
// 아무 말도 안 하면 시리 받아쓰기가 앞의 말을 다시 줄 때가 있음 → 방금 한 말과 똑같은 말이 이 시간 안에 오면 멈춤
export const REPEAT_MS = 60_000;
export const VOICE_HINT = '[음성 대화] 이 답은 시리가 소리 내어 읽어 줘요. 말하듯이 두세 문장으로 짧게 답하세요. 목록·표·링크·이모지·마크다운은 쓰지 마세요. 조사가 많이 필요한 일이면 핵심만 먼저 말하고, 자세한 내용은 하루 앱에서 볼 수 있다고 알려 주세요.';
// 대화를 끝내는 말: 덧붙는 말(그래·이제·해·응 등)을 빼고 남은 게 끝내는 말뿐이면 끝.
// "그래 고마워", "중단 해 이제", "이제 그만해"는 끝, "그만 말하고 요약해 줘"처럼 할 일이 섞이면 질문으로 봄.
const END_WORDS = new Set([
  '그만', '그만해', '그만해요', '그만할게', '그만하자', '그만하고', '끝', '끝내', '끝내자', '끝내줘', '끝낼게', '끝이야',
  '중단', '중단해', '중단해줘', '중지', '중지해', '멈춰', '멈춰줘', '스톱', '종료', '종료해', '종료해줘',
  '됐어', '됐어요', '됐다', '고마워', '고마워요', '고맙다', '고마웠어', '고맙습니다', '감사합니다', '감사해', '감사해요', '땡큐', '알겠어', '알겠어요',
  '수고', '수고해', '수고해요', '수고했어', '수고했어요', '수고했다', '수고많았어', '수고많았어요', '수고하셨어요', '수고하셨습니다',
  '고생했어', '고생했어요', '고생했다', '고생많았어', '고생많았어요', '고생하셨어요', '고생하셨습니다',
  '이만', '이만할게', '이만하자', '잘했어', '잘했어요', '바이', '바이바이', '잘있어', '잘자', '잘자요',
]);
const FILLERS = new Set(['그래', '그래요', '응', '어', '네', '예', '아', '음', '자', '이제', '그럼', '그냥', '오케이', '좋아', '됐고', '해', '해줘', '줘', '요', '할게', '하루', '하루야', '하루', '비서', '비서야', '훈비스', '훈비스야', '정말', '진짜', '많이', '너무', '오늘', '다들']);
export function isEndWord(text) {
  const words = String(text || '').replace(/[.,!?~。…"'’”]+/g, ' ').split(/\s+/).filter(Boolean);
  const rest = words.filter(word => !FILLERS.has(word));
  if (!rest.length) return false;
  return rest.every(word => END_WORDS.has(word)) || END_WORDS.has(rest.join('')) || END_WORDS.has(words.join(''));
}

// messenger: createMessengerRoutes의 결과 (startChat·checkSend·notifyReply·store)
export function createSiriRoutes({db, messenger, now = Date.now, waitMs = SIRI_WAIT_MS}) {
  const accounts = createAccountStore(db);
  const access = `feature:${HUNBIS}`;
  const siriTokens = userId => accounts.listDeviceTokens(userId).filter(t => t.scopes.includes(SIRI_SCOPE));

  // 단축어는 오류 응답도 그대로 읽어 주므로 answer에 사람 말로 담음
  const fail = (status, message) => new Reply({status, body: {answer: message, error: message, next: 'stop'}});

  function who(req) {
    const header = String(req.headers.authorization || '');
    const found = header.startsWith('Bearer ') ? accounts.findDeviceToken(header.slice(7).trim()) : null;
    if (!found || !found.scopes.includes(SIRI_SCOPE)) return null;
    return found.account;
  }

  function isRepeat(userId, conversationId, text) {
    const last = messenger.store.listMessages(userId, conversationId, {limit: 4}).messages.filter(m => m.role === 'user').at(-1);
    return Boolean(last) && last.text.trim() === text.trim() && now() - last.createdAt < REPEAT_MS;
  }

  async function ask({req, body}) {
    const account = who(req);
    if (!account) return fail(401, '하루 시리 토큰이 맞지 않아요. 하루 설정의 시리 단축어에서 토큰을 다시 만들어 주세요.');
    if (!canUse(account, HUNBIS)) return fail(403, '이 계정은 하루를 쓸 수 없어요.');
    let chat;
    try {
      if (isEndWord(body?.text)) return {answer: BYE_ANSWER, next: 'stop'};
      const {text} = messenger.checkSend(account, {text: body?.text});
      // 시리로 방금 이야기하던 대화가 있으면 이어서, 아니면 새 대화
      const recent = messenger.store.latestConversation(account.id, 'siri');
      const conversation = recent && now() - recent.updatedAt < SIRI_CONTINUE_MS ? recent : null;
      if (conversation && isRepeat(account.id, conversation.id, text)) return {answer: REPEAT_ANSWER, next: 'stop', conversation: conversation.id};
      chat = await messenger.startChat({account, conversation, text, source: 'siri', hint: VOICE_HINT});
    } catch (error) {
      if (error instanceof ApiError) return fail(error.status, error.message);
      throw error;
    }

    const running = chat.run();
    let timer;
    const late = new Promise(resolve => { timer = setTimeout(() => resolve(null), waitMs); });
    const result = await Promise.race([running, late]);
    clearTimeout(timer);
    if (!result) {
      // 시리는 먼저 '준비 중'이라고 답하고, 답이 다 되면 휴대폰 알림으로
      running.then(done => messenger.notifyReply(account, chat.conversation, done));
      return {answer: LATER_ANSWER, next: 'stop', conversation: chat.conversation.id, pending: true};
    }
    if (!result.ok) return {answer: result.error, next: 'stop', conversation: chat.conversation.id};
    return {answer: plainText(result.reply.text) || '답이 비어 있어요.', next: 'listen', conversation: chat.conversation.id};
  }

  const routes = [
    {method: 'POST', path: '/api/hunbis/ask', access: 'public', handle: ask},

    {method: 'GET', path: '/api/hunbis/siri/tokens', access, handle: ({account}) => ({
      tokens: siriTokens(account.id).map(({id, name, prefix, createdAt, lastUsedAt}) => ({id, name, prefix, createdAt, lastUsedAt})),
    })},

    {method: 'POST', path: '/api/hunbis/siri/token', access, handle: ({account, body}) => {
      if (siriTokens(account.id).length >= TOKENS_MAX) throw new ApiError(400, `시리 토큰은 ${TOKENS_MAX}개까지예요. 안 쓰는 토큰을 먼저 끊어 주세요.`);
      const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 40) : '시리 단축어';
      const {id, token} = accounts.createDeviceToken(account.id, {name, scopes: [SIRI_SCOPE]}, now());
      accounts.audit({userId: account.id, action: 'siri.token.create', detail: {id}});
      return {id, name, token};
    }},

    {method: 'POST', path: '/api/hunbis/siri/revoke', access, handle: ({account, body}) => {
      const mine = siriTokens(account.id).some(t => t.id === body?.id);
      if (!mine || !accounts.revokeDeviceToken(account.id, body.id, now())) throw new ApiError(404, '토큰을 찾지 못했어요.');
      accounts.audit({userId: account.id, action: 'siri.token.revoke', detail: {id: body.id}});
      return {ok: true};
    }},
  ];

  return routes.map(route => ({...route, core: true}));
}
