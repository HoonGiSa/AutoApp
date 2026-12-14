// 하루(AI 비서)가 쓰는 브리핑 도구 (schedule_briefing_*). 알림 예약 도구는 tools.mjs.
// 브리핑 = 정한 때에 하루가 담긴 부탁을 알아봐서 답을 알림으로. 반복 브리핑은 '시간대'로 묶여 부탁 여러 개를 한 번에 답합니다.

const LIST_WORDS = /브리핑/;
const WHEN = {
  inMinutes: {type: 'integer', description: '지금부터 몇 분 뒤 (한 번만)'},
  time: {type: 'string', description: '시각 HH:MM (24시간, 한국 시간)'},
  date: {type: 'string', description: '날짜 YYYY-MM-DD (한 번짜리)'},
  repeat: {type: 'string', enum: ['none', 'daily', 'weekdays', 'weekly'], description: '반복하면 시간대가 됨'},
  days: {type: 'array', items: {type: 'string', enum: ['월', '화', '수', '목', '금', '토', '일']}, description: 'repeat가 weekly일 때 요일'},
};
const result = item => ({ok: true, id: item.id, name: item.name, items: item.items, when: item.repeat || item.when, ...(item.repeat ? {next: item.when} : {}), ...(item.merged ? {merged: true} : {})});

// 미리 챙기기: 브리핑 이야기가 나오면 지금 걸린 브리핑을 먼저 받아 둠 (있는 시간대에 더하거나 고치려면 필요)
export const briefingPrefetch = ({text}) => (LIST_WORDS.test(text) ? {} : null);

export function briefingTools({service}) {
  return [
    {
      name: 'briefing_add',
      description: '브리핑을 겁니다: 정한 때에 하루가 부탁을 알아봐서 답을 휴대폰 알림으로 보냅니다 ("매일 아침 7시에 오늘 날씨랑 일정 알려 줘", "내일 6시에 퇴근길 교통 알려 줘"). '
        + '그때 알아봐야 답할 수 있는 부탁에 씁니다. 정해진 글만 알리면 되는 것("빨래 꺼내라고 알려 줘")은 schedule_add. '
        + 'items는 그때 받을 부탁 문장들(예: 오늘 날씨를 알려 줘). 때는 schedule_add와 같은 방식(inMinutes, 또는 time과 필요하면 date·repeat·days). '
        + '반복 브리핑은 시간대로 묶입니다: 같은 때(같은 반복·시각)의 시간대가 이미 있으면 새로 만들지 않고 거기에 부탁이 더해집니다(결과 merged: true). '
        + '"아침 브리핑에 ~도 넣어 줘"처럼 있는 시간대를 가리키면 schedule_briefing_list로 그 시간대의 시각을 보고 같은 repeat·time으로 부르세요. '
        + '시간대는 5개, 한 번짜리는 5개, 시간대마다 부탁 5개까지. 결과의 when과 items(지금 그 시간대에 담긴 부탁)를 사용자에게 확인해 주세요.',
      input: {
        type: 'object',
        properties: {
          items: {type: 'array', items: {type: 'string'}, description: '부탁 문장들 (예: ["오늘 날씨를 알려 줘", "오늘 일정을 알려 줘"])'},
          name: {type: 'string', description: '시간대 이름 (비우면 아침 브리핑·저녁 브리핑처럼 시각으로 지음)'},
          ...WHEN,
        },
        required: ['items'],
        additionalProperties: false,
      },
      // talk.room: 하루 비서 대화에서 부탁받았으면 그 대화 id → 결과를 그 대화에 올림
      run: async ({args, account, talk}) => result(service.create(account, args, {conversationId: talk?.room || null})),
    },
    {
      name: 'briefing_list',
      readOnly: true,
      prefetch: briefingPrefetch,
      description: '사용자가 걸어 둔 브리핑 목록: slots(시간대 — id, 이름, 반복, 담긴 부탁 items, 꺼 둔 것은 off)와 once(한 번짜리). 브리핑을 고치거나 지우기 전에 씁니다.',
      input: {type: 'object', properties: {}, additionalProperties: false},
      run: async ({account}) => {
        const {slots, once, limits} = service.list(account);
        const brief = item => ({id: item.id, name: item.name, items: item.items, when: item.repeat || item.when, ...(item.repeat ? {next: item.when} : {}), ...(item.enabled ? {} : {off: true})});
        return {slots: slots.map(brief), once: once.map(brief), limits};
      },
    },
    {
      name: 'briefing_update',
      description: '걸어 둔 브리핑을 고칩니다 (schedule_briefing_list의 id). 바꿀 것만 주세요: items는 부탁 목록 전체(부탁을 빼거나 바꿀 때 남길 것을 모두 적음), name은 시간대 이름, '
        + '때를 바꾸려면 때 전체를 다시 주세요(time과 repeat·days, 한 번짜리는 inMinutes 또는 time·date). 꺼 둔 시간대는 고치면 다시 켜집니다.',
      input: {
        type: 'object',
        properties: {id: {type: 'string'}, items: {type: 'array', items: {type: 'string'}}, name: {type: 'string'}, ...WHEN},
        required: ['id'],
        additionalProperties: false,
      },
      run: async ({args, account}) => result(service.update(account, args)),
    },
    {
      name: 'briefing_delete',
      description: '브리핑(시간대 전체나 한 번짜리)을 지웁니다 (schedule_briefing_list의 id). 시간대에서 부탁 하나만 빼려면 schedule_briefing_update의 items로. 어떤 것인지 헷갈리면 사용자에게 먼저 확인하세요.',
      input: {type: 'object', properties: {id: {type: 'string'}}, required: ['id'], additionalProperties: false},
      run: async ({args, account}) => service.remove(account, args),
    },
  ];
}
