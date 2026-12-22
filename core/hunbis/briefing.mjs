import {plainText} from '../../public/hunbis/voice-rules.js';

// 브리핑 예약이 하루에게 대신 묻기 (modules/schedule이 때를 재고, 여기서 하루 메신저로 물음).
// 결과 글은 모두 하루 비서 대화에 올립니다(묻는 글은 남기지 않음 — 그 대화에는 사용자가 직접 한 말만 남김, 사용자 결정 2026-12-14·22. 예전에는 시간대마다 전용 대화가 있었음).
// 뒤 실행 전용 비서에게 한 번 쓰고 버리는 세션으로 묻습니다(messenger.report의 apart — 도는 동안에도 대화할 수 있고, 날마다 도는 브리핑의 묻는 글·도구 결과가
// 대화의 기억에 쌓이지 않게). 올라간 결과 글은 사용자가 그 대화에서 다음 말을 할 때 서버가 하루에게 함께 넘깁니다.
// 하루가 할 수 있는 일은 평소 대화와 같습니다(막아 둔 도구를 열지 않음).

export const BRIEFING_HINT = '[예약 브리핑] 사용자가 미리 걸어 둔 부탁이에요. 예약한 시각이 되어 하루 서버가 대신 물어요. 사용자는 지금 대화를 보고 있지 않고 답은 휴대폰 알림으로 가니, 되묻지 말고 지금 알아볼 수 있는 만큼 알아봐서 답하세요. 알림에는 답의 앞부분만 보이니 첫 한두 문장에 가장 중요한 것을 먼저 쓰고, 부탁이 여러 개면 그 뒤에 부탁마다 짧게 나눠 쓰세요. 존댓말로. 이 부탁으로 새 예약을 걸지는 마세요.';

// messenger: createMessengerRoutes의 결과. prefetch: createPrefetcher의 결과(부탁에 맞는 하루 앱 자료를 서버가 먼저 받아 붙임 — 없으면 자료 없이)
// brief({account, text: 물을 글, title: 시간대 이름}) → {ok, text | error, conversationId}
export function createBriefer({messenger, prefetch = null}) {
  return async function brief({account, text, title = ''}) {
    const {id} = messenger.room(account);
    const checked = messenger.checkSend(account, {text}, {whileBusy: true}); // 사용자가 대화하는 중이어도 됨
    const head = `**${title || '예약한 일'}**`; // 맨 위에 무슨 결과인지 한 줄
    const found = prefetch ? await prefetch.gather(account, checked.text).catch(() => '') : '';
    // 알림은 부르는 쪽(예약 모듈)이 보냄
    const posted = await messenger.report({
      account, conversationId: id, quiet: true, head, apart: true,
      prompt: [BRIEFING_HINT, found, checked.text].filter(Boolean).join('\n\n'), fallback: `${head}\n\n이번에는 결과를 만들지 못했어요.`,
    });
    if (!posted) return {ok: false, error: '하루를 쓸 수 없는 계정이에요.', conversationId: id};
    return posted.asked
      ? {ok: true, text: plainText(posted.reply.text.split('\n\n').slice(1).join('\n\n')), conversationId: id}
      : {ok: false, error: '하루가 지금 답하지 못했어요.', conversationId: id};
  };
}
