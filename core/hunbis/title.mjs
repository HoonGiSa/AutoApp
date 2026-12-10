import {TITLE_MAX} from '../messenger-store.mjs';

// 대화 제목 짓기: 새 대화는 첫 글 앞부분을 제목으로 만들어 두고(바로 보임), 첫 답이 끝난 뒤 뒤에서 하루에게 한 번 물어 알맞은 제목으로 바꿉니다.
// - 답을 기다리는 시간과 상관없음(답이 다 온 뒤에 시작). 실패하면 첫 글 제목 그대로.
// - 대화와 다른 오픈클로 세션(haru-title-<무작위>)으로 묻고 끝나면 그 세션을 지움 → 대화 기억에 안 섞임.
// - 사람이 이름을 바꾼 대화·예전 대화는 건드리지 않음(messenger-store setAutoTitle이 title_by = 'first'만 바꿈).

export const TITLE_SESSION_PREFIX = 'haru-title-';
const QUESTION_MAX = 300;
const ANSWER_MAX = 500;
const cut = (text, max) => { const flat = String(text || '').replace(/\s+/g, ' ').trim(); return flat.length > max ? `${flat.slice(0, max)}…` : flat; };

export function titlePrompt(question, answer) {
  return [
    '[하루 앱이 보내는 자동 요청이에요. 도구를 쓰지 말고 바로 답해 주세요.]',
    '아래 대화에 붙일 제목을 한국어로 지어 주세요. 무슨 얘기인지 알 수 있게 20자 안쪽 한 줄로, 제목만 답하고 따옴표·마침표·설명은 붙이지 마세요.',
    '',
    `질문: ${cut(question, QUESTION_MAX) || '(첨부만 보냄)'}`,
    `답: ${cut(answer, ANSWER_MAX)}`,
  ].join('\n');
}

// 하루의 답 → 제목 한 줄 (쓸 수 없으면 '')
export function cleanTitle(raw) {
  const line = String(raw || '').split('\n').map(part => part.trim()).find(Boolean) || '';
  const title = line
    .replace(/^제목\s*[:：]\s*/, '')
    .replace(/[*_`#]/g, '')
    .replace(/[.。s]+$/, '')
    .replace(/^["'“”‘’「『《<\[(]+|["'“”‘’」』》>\])]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[.。]+$/, '')
    .trim();
  if (title.length < 2) return '';
  return title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1)}…` : title;
}
