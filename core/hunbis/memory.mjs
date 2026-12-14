import {createSettingsStore} from '../settings-store.mjs';
import {ApiError} from '../errors.mjs';
import {HUNBIS} from '../auth/access.mjs';

// '하루 비서' 대화(계정마다 하나, 목록 맨 위 고정)의 기억: 사용자가 앞으로도 지키라고 한 지시·취향·일하는 방식을 적어 두는 목록.
// 대화가 길어져 오픈클로가 앞부분을 요약(압축)해도 잊지 않도록 하루 서버가 따로 저장하고, 그 대화에 글을 보낼 때마다 앞머리에 붙여 보냅니다.
// 하루가 도구(hunbis_memory_save·list·delete)로 적고 지웁니다. 저장은 계정별 저장 표(user_settings)의 값 하나 — 화면과 맞추는 값이 아니라 USER_DATA_KEYS에는 없음.

export const ROOM_SOURCE = 'assistant';
export const ROOM_TITLE = '하루 비서';
export const MEMORY_KEY = 'haru-assistant-memory-v1';
export const MEMORY_MAX = 30;
export const NOTE_MAX = 300;

export const ROOM_HINT = `[하루 비서 대화] 이 대화는 사용자가 비서 일을 계속 맡기는 고정 대화예요(지워지지 않고 계속 이어짐). 사용자가 앞으로도 지키라고 한 지시·취향·일하는 방식·되풀이할 일의 방법은 hunbis_memory_save로 적어 두세요(한 가지씩 짧게, 바뀌면 hunbis_memory_delete로 지우고 다시 적기). 한 번 하고 끝나는 부탁이나 이미 적힌 것은 적지 않습니다. 아래 '기억해 둔 것'은 사용자가 정한 것이니 이 대화에서 언제나 따르고, 무엇을 기억하는지 물으면 그대로 알려 주세요. 정한 때마다 되풀이할 일은 schedule_briefing_add(그때 알아봐서 알려 주기 — 이 대화에서 걸면 결과가 이 대화에 올라오고 알림도 감)나 schedule_add(정해진 글 알림)로 겁니다.`;

export function createMemory({db, now = Date.now}) {
  const settings = createSettingsStore(db);

  function list(userId) {
    try {
      const notes = JSON.parse(settings.list(userId)[MEMORY_KEY] || '[]');
      return Array.isArray(notes) ? notes.filter(note => typeof note?.text === 'string') : [];
    } catch {
      return [];
    }
  }
  const save = (userId, notes) => settings.set(userId, MEMORY_KEY, JSON.stringify(notes), now());

  function add(userId, text) {
    const clean = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
    if (!clean) throw new ApiError(400, '기억할 내용을 적어 주세요.');
    if (clean.length > NOTE_MAX) throw new ApiError(400, `한 가지는 ${NOTE_MAX}자까지예요. 더 짧게 나눠 적어 주세요.`);
    const notes = list(userId);
    if (notes.some(note => note.text === clean)) return notes;
    if (notes.length >= MEMORY_MAX) throw new ApiError(400, `기억은 ${MEMORY_MAX}가지까지예요. 필요 없는 것을 지운 뒤 다시 적어 주세요.`);
    const next = [...notes, {text: clean, at: now()}];
    save(userId, next);
    return next;
  }

  // number: 목록의 번호(1부터)
  function remove(userId, number) {
    const notes = list(userId);
    const index = Number(number) - 1;
    if (!Number.isInteger(index) || !notes[index]) throw new ApiError(404, '그 번호의 기억이 없어요. hunbis_memory_list로 번호를 다시 확인해 주세요.');
    const next = notes.filter((_, i) => i !== index);
    save(userId, next);
    return next;
  }

  const numbered = notes => notes.map((note, i) => ({number: i + 1, text: note.text}));

  // 하루 비서 대화에 글을 보낼 때 앞머리에 붙일 안내 (하루에게만 보임, 대화 기록엔 안 남음)
  function hint(userId) {
    const notes = list(userId);
    const body = notes.length ? notes.map((note, i) => `${i + 1}. ${note.text}`).join('\n') : '(아직 없음)';
    return `${ROOM_HINT}\n[기억해 둔 것]\n${body}\n[기억 끝]`;
  }

  const tools = [
    {
      name: 'memory_save',
      description: '하루 비서 대화에서 사용자가 앞으로도 계속 지키라고 한 것을 기억해 둡니다(지시·취향·일하는 방식·되풀이할 일의 방법 — 예: "보고서는 항상 워드 파일로", "메일 초안은 존댓말로 짧게"). 한 가지씩 짧은 문장으로. 대화가 길어져도 잊지 않고, 하루 비서 대화에서 언제나 함께 보입니다. 한 번 하고 끝나는 부탁은 적지 않습니다.',
      input: {type: 'object', properties: {text: {type: 'string', description: `기억할 한 가지 (${NOTE_MAX}자까지)`}}, required: ['text'], additionalProperties: false},
      run: ({args, account}) => ({ok: true, memory: numbered(add(account.id, args.text))}),
    },
    {
      name: 'memory_list',
      readOnly: true,
      description: '기억해 둔 것 목록(번호·내용). 지우기 전에 번호를 확인할 때 씁니다.',
      input: {type: 'object', properties: {}, additionalProperties: false},
      run: ({account}) => ({memory: numbered(list(account.id)), max: MEMORY_MAX}),
    },
    {
      name: 'memory_delete',
      description: '기억해 둔 것 하나를 지웁니다(번호). 사용자가 그만 지키라고 했거나 내용이 바뀌었을 때 — 바뀐 것은 지운 뒤 hunbis_memory_save로 다시 적습니다. 번호는 지우면 당겨지니 여러 개를 지울 때는 큰 번호부터.',
      input: {type: 'object', properties: {number: {type: 'integer', description: '목록의 번호 (1부터)'}}, required: ['number'], additionalProperties: false},
      run: ({args, account}) => ({ok: true, memory: numbered(remove(account.id, args.number))}),
    },
  ];

  // 화면용: 하루 비서 대화의 '기억' 시트가 목록을 보고 지움 (적는 것은 하루에게 말로)
  const access = `feature:${HUNBIS}`;
  const routes = [
    {method: 'GET', path: '/api/hunbis/memory', access, core: true, handle: ({account}) => ({memory: numbered(list(account.id)), max: MEMORY_MAX})},
    // text도 같이 받아 그 번호의 글이 맞을 때만 지움 (그사이 하루가 목록을 바꿨으면 엉뚱한 것을 지우지 않게)
    {method: 'POST', path: '/api/hunbis/memory/delete', access, core: true, handle: ({body, account}) => {
      const notes = list(account.id);
      const index = notes.findIndex((note, i) => i === Number(body?.number) - 1 && note.text === body?.text);
      if (index < 0) throw new ApiError(409, '기억 목록이 바뀌었어요. 다시 열어 확인해 주세요.');
      return {memory: numbered(remove(account.id, index + 1)), max: MEMORY_MAX};
    }},
  ];

  return {list, add, remove, hint, routes, toolModule: {id: HUNBIS, tools}};
}
