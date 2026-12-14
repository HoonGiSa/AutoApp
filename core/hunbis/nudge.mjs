import {ApiError} from '../errors.mjs';

// 먼저 챙기기 (modules/schedule/nudge.mjs가 때를 재고, 여기서 하루에게 물음).
// 사용자가 시키지 않았는데 하루가 스스로 살펴보는 차례라 **보는 도구만** 쓸 수 있습니다 — 안내 글이 아니라 코드가 막습니다
// (messenger.report의 readOnly → server.mjs talk.readOnly → core/hunbis/mcp.mjs가 readOnly 표시가 없는 도구를 거절: 만들기·고치기·지우기·보내기·작업 시작 모두 안 됨).
// 알릴 것이 없으면 하루가 '[제안 없음]'이라고만 답하고, 그 답은 대화에 올리지 않습니다(알림도 없음). 결과는 하루 비서 대화에 결과 글만.

export const NO_NUDGE = '[제안 없음]';
export const NUDGE_HEAD = '**먼저 챙겨 봤어요**';
export const NUDGE_HINT = [
  '[먼저 챙기기] <사용자>가 켜 둔 기능이에요. 정한 시각이 되어 하루 서버가 물어요. 사용자가 보낸 글이 아니고, 사용자는 지금 대화를 보고 있지 않아요.',
  '지금 사용자에게 먼저 알려 주면 도움이 될 일이 있는지 살펴보세요. 무엇을 볼지는 직접 판단하세요.',
  '이번 차례에는 보는 도구만 쓸 수 있어요(하루 서버가 막아 둠): 만들기·고치기·지우기·보내기·작업 시작은 안 돼요. 해 두면 좋을 일이 있으면 하지 말고 제안만 하세요 — 사용자가 그러라고 하면 그때 할 수 있어요.',
  `알릴 만한 것이 없으면 다른 말 없이 \`${NO_NUDGE}\`라고만 답하세요. 그러면 아무것도 올라가지 않아요. 억지로 만들지 말고, 사용자가 이미 아는 것·지난번에 알린 것을 되풀이하지 마세요.`,
  '알릴 것이 있으면 가장 중요한 것부터 짧게 쓰세요(휴대폰 알림에는 앞부분만 보여요). 존댓말로.',
].join('\n');

// 하루 서버가 먼저 받아 붙여 주는 자료: 오늘·내일 일정과 날씨 (미리 챙기기 장치를 그대로 씀 — core/hunbis/prefetch.mjs, 모델 왕복 없이 코드가 받음).
// 처음 시험에서 하루는 아무 도구도 보지 않고 '제안 없음'이라고 답함(2026-12-15) → 판단할 재료를 사실로 먼저 줌. 그 밖에 무엇을 더 볼지는 하루가 판단.
export const NUDGE_LOOK = '오늘 내일 일정이랑 날씨';

// messenger: createMessengerRoutes의 결과, prefetch: createPrefetcher의 결과(없으면 자료 없이). 하루가 다른 답을 하는 중이면 ApiError(409)를 던짐(부르는 쪽이 기다렸다 다시)
export function createNudger({messenger, prefetch = null}) {
  return async function nudge({account, quiet = false}) {
    const room = messenger.room(account);
    if (messenger.store.pendingReply(account.id)) throw new ApiError(409, '하루가 아직 답하는 중이에요.'); // 자료를 받기 전에 먼저 확인
    const found = prefetch ? await prefetch.gather(account, NUDGE_LOOK).catch(() => '') : '';
    const posted = await messenger.report({
      account, conversationId: room.id, prompt: found ? `${NUDGE_HINT}\n\n${found}` : NUDGE_HINT, fallback: '', head: NUDGE_HEAD, kind: 'nudge', quiet,
      readOnly: true, skip: text => String(text).includes(NO_NUDGE) || !String(text).trim(),
    });
    return {ok: Boolean(posted?.ok), posted: Boolean(posted && !posted.skipped), conversationId: room.id};
  };
}
