import {ROOM_SOURCE} from './memory.mjs';

// 하루 도구에 넘기는 대화 정보: 이 도구 호출이 어느 대화의 어떤 차례에서 왔는지 (server.mjs가 MCP에 넣음)
// - 평소: 하루가 지금 답하고 있는 대화 (답은 계정에서 한 번에 하나)
// - back(뒤 실행 전용 비서의 토큰으로 온 호출 — 브리핑·모니터링): 지금 도는 뒤 실행의 대화. 사용자와의 대화가 동시에 돌고 있어도 섞이지 않음.
//   사용자가 방금 한 말이 아니므로 승인(askedAt·pressedAt)은 언제나 없음. 도는 뒤 실행이 없으면 보는 도구만.
// 돌려주는 값 {conversationId, room, readOnly, back, askedAt, pressedAt()}
//   room: 하루 비서 대화면 그 id (거기서 건 브리핑은 결과를 그 대화에 올림)
//   askedAt: 이 답이 사용자가 방금 직접 한 말에 대한 것일 때 그 말의 시각 (뒤에서 도는 일의 결과 글에는 없음) — 승인이 필요한 도구(메일 정리·보내기)가 봄
//   pressedAt(): 이 대화에서 승인한 시각(한 번만 쓰임) — 승인했는지는 코드가 기록으로 확인
export function createTalk({messenger, pressedAt}) {
  const {store} = messenger;
  const roomOf = conversation => (conversation?.source === ROOM_SOURCE ? conversation.id : null);

  return function talk(account, {back = false} = {}) {
    if (back) {
      const run = messenger.backRun(account.id);
      const conversation = run ? store.getConversation(account.id, run.conversationId) : null;
      return {back: true, readOnly: !conversation || run.readOnly, conversationId: conversation?.id ?? null, room: roomOf(conversation), askedAt: null, pressedAt: () => 0};
    }
    const pending = store.pendingReply(account.id);
    const conversation = pending ? store.getConversation(account.id, pending.conversationId) : null;
    if (!conversation) return null;
    const [before, reply] = store.turnMessages(account.id, conversation.id, 2);
    const asked = reply && before?.role === 'user' && reply.createdAt - before.createdAt <= 5 ? before.createdAt : null;
    return {back: false, readOnly: false, conversationId: conversation.id, room: roomOf(conversation), askedAt: asked, pressedAt: () => pressedAt(account.id, conversation.id)};
  };
}
