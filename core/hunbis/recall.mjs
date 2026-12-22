import {HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';
import {createMessengerStore} from '../messenger-store.mjs';

// 지난 대화 찾아보기: 하루가 이 계정의 대화 기록(하루 DB, 모든 대화)을 찾아 읽는 도구 둘. 보기만 함.
// 오픈클로는 대화가 길어지면 앞부분을 요약하고 대화마다 기억이 따로지만, 하루 DB에는 글이 그대로 남아 있어 '지난달에 말한 그 식당'을 꺼내 볼 수 있습니다.
// 지운 대화는 DB에서도 지워져 나오지 않습니다. 첨부는 이름만(내용은 안 봄).

export const FOUND_MAX = 10;
export const AROUND_MAX = 10;
const WORDS_MAX = 6;
const QUERY_MAX = 100;
const EXCERPT = 240;
const EACH_MAX = 2500;
const TOTAL_MAX = 9000; // 도구 결과 한도(mcp.mjs RESULT_MAX 12000자) 안쪽
const KST = 9 * 3600 * 1000;
const DAY = 24 * 3600 * 1000;

const stamp = at => new Date(at + KST).toISOString().slice(0, 16).replace('T', ' ');
const who = role => (role === 'user' ? '사용자' : '하루');

// 'YYYY-MM-DD'(한국 날짜) → 그날 0시의 UTC 밀리초
function dayStart(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== value) throw new ApiError(400, `${label}은 2026-12-21 같은 날짜로 적어 주세요.`);
  return at - KST;
}

// 찾은 낱말이 보이는 앞뒤를 잘라 줌
function excerpt(text, words) {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= EXCERPT) return flat;
  const lower = flat.toLowerCase();
  const at = Math.min(...words.map(word => lower.indexOf(word.toLowerCase())).filter(i => i >= 0), flat.length);
  const from = at === flat.length ? 0 : Math.max(0, Math.min(at - 60, flat.length - EXCERPT));
  return `${from ? '…' : ''}${flat.slice(from, from + EXCERPT)}${from + EXCERPT < flat.length ? '…' : ''}`;
}

export function createRecall({db}) {
  const store = createMessengerStore(db);

  function search(userId, {words: raw = '', from, to} = {}, talk = null) {
    const query = String(raw ?? '').trim();
    if (query.length > QUERY_MAX) throw new ApiError(400, `찾을 말은 ${QUERY_MAX}자까지예요.`);
    const words = [...new Set(query.split(/\s+/).filter(Boolean))].slice(0, WORDS_MAX);
    const since = dayStart(from, 'from');
    const last = dayStart(to, 'to');
    if (!words.length && since === null && last === null) throw new ApiError(400, '찾을 말이나 날짜를 적어 주세요.');
    const range = {since, until: last === null ? null : last + DAY, limit: FOUND_MAX,
      except: talk?.askedAt ? {conversationId: talk.conversationId, since: talk.askedAt} : null}; // 방금 한 질문 자신은 빼고
    // 낱말이 모두 든 글 먼저, 하나도 없으면 하나라도 든 글
    let found = store.findMessages(userId, {...range, words, all: true});
    const loose = !found.total && words.length > 1;
    if (loose) found = store.findMessages(userId, {...range, words, all: false});
    return {
      total: found.total,
      ...(loose ? {note: '낱말이 모두 든 글은 없어서 하나라도 든 글이에요.'} : {}),
      found: found.messages.map(m => ({message: m.id, at: stamp(m.createdAt), who: who(m.role), talk: m.title, text: excerpt(m.text, words)})),
    };
  }

  function read(userId, {message: id, around = 3} = {}) {
    const center = store.getMessage(userId, String(id || ''));
    if (!center || center.status === 'pending') throw new ApiError(404, '그 글을 찾지 못했어요. hunbis_talk_search가 준 message 값을 그대로 적어 주세요.');
    const count = Math.min(AROUND_MAX, Math.max(0, Math.trunc(Number(around)) || 0));
    const {title, before, after} = store.messagesAround(userId, center.id, count);
    let room = TOTAL_MAX;
    const kept = new Map();
    // 고른 글부터 가까운 순서로 자리를 줌
    const near = [center, ...Array.from({length: count}, (_, i) => [after[i], before.at(-1 - i)]).flat().filter(Boolean)];
    for (const m of near) {
      const text = m.text.length > EACH_MAX ? `${m.text.slice(0, EACH_MAX)}…(뒤는 줄임)` : m.text;
      if (text.length > room) break;
      room -= text.length;
      kept.set(m.id, text);
    }
    return {
      talk: title,
      messages: [...before, center, ...after].filter(m => kept.has(m.id)).map(m => ({
        message: m.id, at: stamp(m.createdAt), who: who(m.role), text: kept.get(m.id), ...(m.files.length ? {files: m.files.map(f => f.name)} : {}),
      })),
    };
  }

  const tools = [
    {
      name: 'talk_search',
      readOnly: true,
      description: `사용자와 하루가 지금까지 나눈 대화 기록 전체(다른 대화, 요약되어 기억나지 않는 예전 글, 브리핑·모니터링이 올린 글 포함)에서 글을 찾습니다. 지금 대화에서 보이지 않는 예전 이야기를 사용자가 가리킬 때("전에 말한 그거") 쓸 수 있어요. 대화 기록은 memory_search가 아니라 여기에 있습니다. 글자가 그대로 든 글만 찾으므로 조사를 뺀 짧은 낱말이 잘 맞습니다. 최근 것부터 ${FOUND_MAX}개까지, 앞뒤를 자른 글과 message 값을 돌려줍니다. 사용자가 지운 대화는 없습니다.`,
      input: {type: 'object', properties: {
        words: {type: 'string', description: '찾을 낱말 (띄어 쓰면 모두 든 글 먼저, 날짜만으로 찾을 때는 비워 둠)'},
        from: {type: 'string', description: '이 날짜부터 (한국 날짜 YYYY-MM-DD)'},
        to: {type: 'string', description: '이 날짜까지 (한국 날짜 YYYY-MM-DD)'},
      }, additionalProperties: false},
      run: ({args, account, talk}) => search(account.id, args, talk),
    },
    {
      name: 'talk_read',
      readOnly: true,
      description: 'hunbis_talk_search로 찾은 글 하나를 그 앞뒤 글과 함께 읽습니다.',
      input: {type: 'object', properties: {
        message: {type: 'string', description: '찾은 글의 message 값'},
        around: {type: 'integer', description: `앞뒤로 몇 개씩 (0~${AROUND_MAX}, 없으면 3)`},
      }, required: ['message'], additionalProperties: false},
      run: ({args, account}) => read(account.id, args),
    },
  ];

  return {search, read, toolModule: {id: HUNBIS, tools}};
}
