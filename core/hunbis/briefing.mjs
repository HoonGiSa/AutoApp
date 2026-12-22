import {plainText} from '../../public/hunbis/voice-rules.js';
import {ROOM_SOURCE} from './memory.mjs';

// 브리핑 예약이 하루에게 대신 묻기 (modules/schedule이 때를 재고, 여기서 하루 메신저로 물음 — 시리 단축어와 같은 길).
// 반복 브리핑(시간대)은 시간대마다 전용 대화 하나에, 한 번짜리 브리핑은 모두 '한 번짜리 브리핑' 대화 하나에 쌓입니다.
// 하루 비서 대화에서 건 브리핑은 그 대화에 **결과만** 올립니다(묻는 글은 대화에 남기지 않음 — 그 대화에는 사용자가 직접 한 말만 남김, 사용자 결정 2026-12-14).
// 그때는 그 대화의 세션이 아니라 뒤 실행 전용 비서에게 한 번 쓰고 버리는 세션으로 묻습니다(messenger.report의 apart, 2026-12-21~22 — 도는 동안에도 대화할 수 있고 — 날마다 도는 브리핑의 묻는 글·도구 결과가
// 대화의 기억에 쌓이지 않게). 올라간 결과 글은 사용자가 그 대화에서 다음 말을 할 때 서버가 하루에게 함께 넘깁니다.
// 하루가 할 수 있는 일은 평소 대화와 같습니다(막아 둔 도구를 열지 않음).

export const BRIEFING_HINT = '[예약 브리핑] 사용자가 미리 걸어 둔 부탁이에요. 예약한 시각이 되어 하루 서버가 대신 물어요. 사용자는 지금 대화를 보고 있지 않고 답은 휴대폰 알림으로 가니, 되묻지 말고 지금 알아볼 수 있는 만큼 알아봐서 답하세요. 알림에는 답의 앞부분만 보이니 첫 한두 문장에 가장 중요한 것을 먼저 쓰고, 부탁이 여러 개면 그 뒤에 부탁마다 짧게 나눠 쓰세요. 존댓말로. 이 부탁으로 새 예약을 걸지는 마세요.';
export const ONCE_SOURCE = 'briefing-once';
const ONCE_TITLE = '한 번짜리 브리핑';
const TITLE_MAX = 40;
const short = text => (text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1)}…` : text);

// messenger: createMessengerRoutes의 결과. 돌려주는 함수는 하루가 다른 답을 하는 중이면 ApiError(409)를 던짐(부르는 쪽이 잠깐 기다렸다 다시)
// brief({account, text: 물을 글, title: 시간대 이름, conversationId, shared: 한 번짜리면 true})
// prefetch: createPrefetcher의 결과(부탁에 맞는 하루 앱 자료를 서버가 먼저 받아 붙임 — 없으면 자료 없이)
export function createBriefer({messenger, prefetch = null}) {
  return async function brief({account, text, title = '', conversationId = null, shared = false}) {
    const bound = conversationId ? messenger.store.getConversation(account.id, conversationId) : null;
    const checked = messenger.checkSend(account, {text}, {whileBusy: bound?.source === ROOM_SOURCE}); // 뒤 실행은 사용자가 대화하는 중이어도 됨
    // 하루 비서 대화에 묶인 브리핑: 사용자 글 없이 하루의 결과 글만 올림 (맨 위에 무슨 결과인지 한 줄). 알림은 부르는 쪽(예약 모듈)이 보냄
    if (bound?.source === ROOM_SOURCE) {
      const found = prefetch ? await prefetch.gather(account, checked.text).catch(() => '') : '';
      const posted = await messenger.report({
        account, conversationId: bound.id, quiet: true, head: `**${title || '예약한 일'}**`, apart: true,
        prompt: [BRIEFING_HINT, found, checked.text].filter(Boolean).join('\n\n'), fallback: `**${title || '예약한 일'}**\n\n이번에는 결과를 만들지 못했어요.`,
      });
      if (!posted) return {ok: false, error: '하루를 쓸 수 없는 계정이에요.', conversationId: bound.id};
      return posted.asked
        ? {ok: true, text: plainText(posted.reply.text.split('\n\n').slice(1).join('\n\n')), conversationId: bound.id}
        : {ok: false, error: '하루가 지금 답하지 못했어요.', conversationId: bound.id};
    }
    const existing = shared ? messenger.store.latestConversation(account.id, ONCE_SOURCE) : bound;
    const chat = await messenger.startChat({account, conversation: existing, text: checked.text, source: shared ? ONCE_SOURCE : 'briefing', hint: BRIEFING_HINT});
    // 목록에서 알아보기 쉬운 제목으로 고정 (하루가 제목을 다시 짓지 않게, 시간대 이름을 바꾸면 따라감)
    const wanted = shared ? ONCE_TITLE : short(`브리핑 · ${title || checked.text}`);
    if (chat.conversation.title !== wanted) messenger.store.renameConversation(account.id, chat.conversation.id, wanted);
    const result = await chat.run();
    return result.ok
      ? {ok: true, text: plainText(result.reply.text), conversationId: chat.conversation.id}
      : {ok: false, error: result.error, conversationId: chat.conversation.id};
  };
}
