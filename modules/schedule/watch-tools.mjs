import {DAYS_DEFAULT, DAYS_MAX, EVERY_DEFAULT, EVERY_MAX, EVERY_MIN, WATCH_MAX, WATCH_TASK_MAX} from './watch-service.mjs';

// 하루(AI 비서)가 쓰는 감시 도구 (schedule_watch_*). 알림 예약 도구는 tools.mjs, 브리핑 도구는 briefing-tools.mjs.
// 감시 = 정한 간격마다 뒤에서 확인만 하고, 알릴 일이 생겼을 때만 이 대화에 글과 휴대폰 알림으로 알림.

const LIST_WORDS = /감시|지켜보|지켜봐/;
const brief = item => ({
  id: item.id, name: item.name, task: item.task, every: item.every, until: item.until, ...(item.keep ? {repeat: true} : {}),
  ...(item.enabled ? {next: item.next} : {off: true, ...(item.stateText ? {why: item.stateText} : {})}), ...(item.last ? {last: item.last} : {}),
});

// 미리 챙기기: 감시 이야기가 나오면 지금 걸린 감시를 먼저 받아 둠
export const watchPrefetch = ({text}) => (LIST_WORDS.test(text) ? {} : null);

export function watchTools({service}) {
  return [
    {
      name: 'watch_add',
      description: '감시를 겁니다: 정한 간격마다 뒤에서 확인하고, 사용자가 정한 조건에 맞을 때만 이 대화에 글과 휴대폰 알림으로 알립니다 ("이 상품이 3만 원 아래로 내려가면 알려 줘", "토요일 그 공연 표가 나오면 알려 줘", "그 게시판에 새 공지가 올라오면 알려 줘"). '
        + '웹을 열어 볼 수 있고 사용자가 로그인해 둔 사이트도 볼 수 있습니다. **확인만 합니다** — 담기·예매·예약·결제는 하지 않고, 알림을 받은 사용자가 시키면 그때 합니다. '
        + '정해진 때에 한 번 알아봐 주는 것은 schedule_briefing_add, 적어 둔 글만 알리는 것은 schedule_add. '
        + `task에는 무엇을 어디서 확인하고 어떤 때 알릴지를 이 대화를 못 본 사람도 알 수 있게 적습니다(상품·공연 이름, 주소, 날짜, 기준 값). everyMinutes는 확인 간격 ${EVERY_MIN}~${EVERY_MAX}분(없으면 ${EVERY_DEFAULT}분), days는 지켜보는 기간 1~${DAYS_MAX}일(없으면 ${DAYS_DEFAULT}일, 지나면 끝났다고 알리고 지움). `
        + `한 번 알리면 꺼집니다(repeat: true면 알린 뒤에도 기간 끝까지 계속). 계정마다 ${WATCH_MAX}개까지. 걸면 곧바로 한 번 확인합니다. 결과의 task·every·until을 사용자에게 확인해 주세요.`,
      input: {
        type: 'object',
        properties: {
          task: {type: 'string', description: `무엇을 어디서 확인하고 어떤 때 알릴지 (${WATCH_TASK_MAX}자까지)`},
          name: {type: 'string', description: '목록에 보일 짧은 이름 (비우면 task 앞부분)'},
          everyMinutes: {type: 'integer', description: `확인 간격(분) ${EVERY_MIN}~${EVERY_MAX}`},
          days: {type: 'integer', description: `지켜보는 기간(일) 1~${DAYS_MAX}`},
          repeat: {type: 'boolean', description: '알린 뒤에도 계속 지켜봄'},
        },
        required: ['task'],
        additionalProperties: false,
      },
      // talk.conversationId: 부탁받은 대화 — 알릴 일이 생기면 그 대화에 올림
      run: async ({args, account, talk}) => ({ok: true, ...brief(service.create(account, args, {conversationId: talk?.conversationId || null}))}),
    },
    {
      name: 'watch_list',
      readOnly: true,
      prefetch: watchPrefetch,
      description: '사용자가 걸어 둔 감시 목록: id, 이름, 내용(task), 간격, 끝나는 날, 다음 확인 때(꺼져 있으면 off와 까닭 why), 마지막으로 확인한 결과(last). 감시를 고치거나 지우기 전에, 또는 지금 어떤지 물을 때 씁니다.',
      input: {type: 'object', properties: {}, additionalProperties: false},
      run: async ({account}) => {
        const {items, limits} = service.list(account);
        return {watches: items.map(brief), max: limits.count};
      },
    },
    {
      name: 'watch_update',
      description: '감시를 고치거나 켜고 끕니다. id는 schedule_watch_list에서. 준 것만 바뀝니다(days를 주면 기간을 지금부터 다시 셈). 고치거나 enabled: true로 켜면 곧바로 한 번 확인합니다 — 로그인이 필요해 멈춘 감시는 사용자가 로그인한 뒤 enabled: true로 다시 켤 수 있습니다.',
      input: {
        type: 'object',
        properties: {
          id: {type: 'string'},
          enabled: {type: 'boolean', description: '켜기(true)·끄기(false)'},
          task: {type: 'string'},
          name: {type: 'string'},
          everyMinutes: {type: 'integer'},
          days: {type: 'integer'},
          repeat: {type: 'boolean'},
        },
        required: ['id'],
        additionalProperties: false,
      },
      run: async ({args, account}) => {
        const {id, enabled, ...rest} = args;
        const changed = Object.values(rest).some(value => value !== undefined && value !== null);
        let item = changed ? service.update(account, {id, ...rest}) : null;
        if (enabled !== undefined || !item) item = service.setEnabled(account, {id, enabled: enabled !== false});
        return {ok: true, ...brief(item)};
      },
    },
    {
      name: 'watch_delete',
      description: '감시를 지웁니다. id는 schedule_watch_list에서.',
      input: {type: 'object', properties: {id: {type: 'string'}}, required: ['id'], additionalProperties: false},
      run: async ({args, account}) => service.remove(account, args),
    },
  ];
}
