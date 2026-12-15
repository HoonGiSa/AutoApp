import {kstDate, localText} from '../calendar/recur.mjs';

// 하루(AI 비서)가 쓰는 예약 도구. 도구 약속은 modules/transit/tools.mjs 머리말 참고.
// 화면(/schedule/notice/)에서도 같은 규칙으로 만들고 고칩니다. 시각 계산은 서버가 해서 '20분 뒤'도 정확합니다. 브리핑 도구는 briefing-tools.mjs.

const LIST_WORDS = /예약|알림|알람|리마인더/; // 브리핑은 briefing-tools.mjs가 챙김
const ASK_WORDS = /목록|뭐|무엇|어떤|있어|있나|있니|보여|확인|걸려|걸어\s*둔|지워|취소|꺼/;

// 미리 챙기기: 걸어 둔 예약을 묻거나 지우려는 말이면 목록을 먼저 받아 둠 ('알려 줘'로 새로 만드는 말은 제외)
export function schedulePrefetch({text}) {
  if (!LIST_WORDS.test(text) || !ASK_WORDS.test(text)) return null;
  return {};
}

export function scheduleTools({service, now = () => Date.now(), pause = null}) {
  return [
    {
      name: 'add',
      description: '때 맞춰 휴대폰 알림을 보내는 예약을 겁니다 ("20분 뒤에 빨래 꺼내라고 알려 줘", "내일 아침 7시에 우산 챙기라고 알려 줘", "매주 월요일 8시에 분리수거 알려 줘"). '
        + '캘린더 일정이 아니라 한 줄 알림입니다(일정으로 남길 것은 calendar_add). text는 알림에 그대로 나올 글. '
        + '그때 알아봐야 답할 수 있는 부탁("매일 아침 7시에 날씨랑 일정 알려 줘")은 이 도구가 아니라 schedule_briefing_add. '
        + '"~분/시간 뒤"는 inMinutes(분)로, 시각을 말하면 time(HH:MM 24시간)과 필요하면 date(YYYY-MM-DD, 비우면 오늘 그 시각·이미 지났으면 내일). '
        + '반복은 repeat: daily(매일) | weekdays(평일) | weekly(매주, days에 요일) | monthly(매월 date의 날짜, date를 비우면 오늘 날짜). '
        + '결과의 when을 사용자에게 그대로 확인해 주세요.',
      input: {
        type: 'object',
        properties: {
          text: {type: 'string', description: '알림 글 (예: 빨래 꺼내기)'},
          inMinutes: {type: 'integer', description: '지금부터 몇 분 뒤 (한 번만)'},
          time: {type: 'string', description: '시각 HH:MM (24시간, 한국 시간)'},
          date: {type: 'string', description: '날짜 YYYY-MM-DD'},
          repeat: {type: 'string', enum: ['none', 'daily', 'weekdays', 'weekly', 'monthly']},
          days: {type: 'array', items: {type: 'string', enum: ['월', '화', '수', '목', '금', '토', '일']}, description: 'repeat가 weekly일 때 요일'},
        },
        required: ['text'],
        additionalProperties: false,
      },
      run: async ({args, account}) => {
        const item = service.create(account, args);
        return {ok: true, id: item.id, text: item.text, when: item.repeat || item.when, ...(item.repeat ? {next: item.when} : {})};
      },
    },
    {
      name: 'list',
      readOnly: true,
      prefetch: schedulePrefetch,
      description: '사용자가 걸어 둔 예약 알림 목록 (id, 글, 다음에 울릴 때, 반복, 꺼 둔 것은 off). 예약을 지우거나 확인하기 전에 씁니다.',
      input: {type: 'object', properties: {}, additionalProperties: false},
      run: async ({account}) => {
        const t = now();
        const {items, limit} = service.list(account);
        return {
          now: `${kstDate(t)} ${localText(t).slice(11)}`,
          schedules: items.filter(item => !item.done).map(item => ({id: item.id, text: item.text, when: item.when, ...(item.repeat ? {repeat: item.repeat} : {}), ...(item.enabled ? {} : {off: true})})),
          limit,
        };
      },
    },
    {
      name: 'update',
      description: '걸어 둔 예약 알림을 고칩니다 (schedule_list의 id). 바꿀 것만 주세요: text만 주면 글만 바뀝니다. '
        + '때를 바꾸려면 schedule_add와 같은 방식으로 때 전체를 다시 주세요(inMinutes, 또는 time과 필요하면 date·repeat·days — 반복 예약의 시각만 바꿀 때도 repeat를 같이). 꺼 둔 예약은 고치면 다시 켜집니다.',
      input: {
        type: 'object',
        properties: {
          id: {type: 'string'},
          text: {type: 'string'},
          inMinutes: {type: 'integer'},
          time: {type: 'string', description: '시각 HH:MM (24시간)'},
          date: {type: 'string', description: '날짜 YYYY-MM-DD'},
          repeat: {type: 'string', enum: ['none', 'daily', 'weekdays', 'weekly', 'monthly']},
          days: {type: 'array', items: {type: 'string', enum: ['월', '화', '수', '목', '금', '토', '일']}},
        },
        required: ['id'],
        additionalProperties: false,
      },
      run: async ({args, account}) => {
        const item = service.update(account, args);
        return {ok: true, id: item.id, text: item.text, when: item.repeat || item.when, ...(item.repeat ? {next: item.when} : {})};
      },
    },
    {
      name: 'delete',
      description: '예약 알림을 지웁니다 (schedule_list의 id). 어떤 예약인지 헷갈리면 사용자에게 먼저 확인하세요.',
      input: {type: 'object', properties: {id: {type: 'string'}}, required: ['id'], additionalProperties: false},
      run: async ({args, account}) => service.remove(account, args),
    },
    ...(pause ? [{
      name: 'pause',
      description: '예약(알림·브리핑·모니터링)을 전부 멈추거나 다시 켭니다. paused: true면 멈춤, false면 다시 켬. 멈춘 동안에는 때가 와도 아무것도 울리지 않고, 그동안 지난 한 번짜리 예약은 울리지 않고 지나갑니다(걸어 둔 예약은 지워지지 않음). 지금 멈춰 있는지는 schedule_list의 paused로 알 수 있습니다.',
      input: {type: 'object', properties: {paused: {type: 'boolean'}}, required: ['paused'], additionalProperties: false},
      run: async ({args, account}) => pause.set(account.id, args.paused === true),
    }] : []),
  ];
}
