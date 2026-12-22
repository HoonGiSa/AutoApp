import {DAYS_DEFAULT, DAYS_MAX, EVERY_DEFAULT, EVERY_MAX, EVERY_MIN, LOOKS, WATCH_MAX, WATCH_TASK_MAX} from './watch-service.mjs';

// 하루(AI 비서)가 쓰는 모니터링 도구 (schedule_watch_* — 코드 이름은 watch 그대로). 알림 예약 도구는 tools.mjs, 브리핑 도구는 briefing-tools.mjs.
// 모니터링 = 정한 간격마다 뒤에서 확인만 하고, 알릴 일이 있을 때만 이 대화에 글과 휴대폰 알림으로 알림. 웹사이트도, 하루 앱 안의 내 자료(일정·메일 등)도 같은 도구로 겁니다.

const LIST_WORDS = /모니터링|감시|지켜보|지켜봐|챙겨 ?보/;
const brief = item => ({
  id: item.id, name: item.name, task: item.task, look: item.look, every: item.every, until: item.until || '끌 때까지', ...(item.keep ? {repeat: true} : {}),
  ...(item.enabled ? {next: item.next} : {off: true, ...(item.stateText ? {why: item.stateText} : {})}), ...(item.last ? {last: item.last} : {}),
});

// 미리 챙기기: 모니터링 이야기가 나오면 지금 걸린 것을 먼저 받아 둠
export const watchPrefetch = ({text}) => (LIST_WORDS.test(text) ? {} : null);

export function watchTools({service}) {
  return [
    {
      name: 'watch_add',
      description: '모니터링을 겁니다: 정한 간격마다 뒤에서 확인하고, 알릴 일이 있을 때만 이 대화에 글과 휴대폰 알림으로 알립니다(알릴 것이 없으면 조용함). '
        + 'look은 무엇을 보는지 — web: 웹사이트(브라우저로 열어 보고 사용자가 로그인해 둔 사이트도 볼 수 있음. "이 상품이 3만 원 아래로 내려가면 알려 줘", "토요일 그 공연 표가 나오면 알려 줘", "그 게시판에 새 공지가 올라오면 알려 줘"), '
        + 'mine: 하루 앱 안의 사용자 자료(일정·메일(보낸 사람·제목, 필요한 메일은 본문)·날씨·예약 목록처럼 보는 도구로 볼 수 있는 것. "답장해야 할 메일이 오면 알려 줘", "아침마다 오늘 일정 중에 준비할 게 있으면 챙겨 줘"). '
        + '**확인만 합니다** — 담기·예매·예약·결제·만들기·고치기·보내기는 하지 않고, 알림을 받은 사용자가 시키면 그때 합니다. '
        + '알릴 것이 없어도 정해진 때마다 알려 주는 것은 schedule_briefing_add, 적어 둔 글만 알리는 것은 schedule_add. '
        + `task에는 무엇을 어디서 확인하고 어떤 때 알릴지를 이 대화를 못 본 사람도 알 수 있게 적습니다(상품·공연 이름, 주소, 날짜, 기준 값). everyMinutes는 확인 간격 ${EVERY_MIN}~${EVERY_MAX}분(없으면 ${EVERY_DEFAULT}분), `
        + `time은 처음 확인할 시각 HH:MM(한국 시간, 없으면 걸자마자 한 번 확인) — everyMinutes ${EVERY_MAX}과 함께 주면 날마다 그 시각. days는 지켜보는 기간 1~${DAYS_MAX}일(없으면 ${DAYS_DEFAULT}일, 지나면 끝났다고 알리고 지움), 0이면 끌 때까지. `
        + `한 번 알리면 꺼집니다(repeat: true면 알린 뒤에도 계속). 계정마다 ${WATCH_MAX}개까지. 결과의 task·every·until·next를 사용자에게 확인해 주세요. 사용자는 예약 › 모니터링 화면에서 걸어 둔 것을 보고 끄거나 지울 수 있습니다.`,
      input: {
        type: 'object',
        properties: {
          task: {type: 'string', description: `무엇을 어디서 확인하고 어떤 때 알릴지 (${WATCH_TASK_MAX}자까지)`},
          look: {type: 'string', enum: LOOKS, description: 'web: 웹사이트 · mine: 하루 앱 안의 사용자 자료 (없으면 web)'},
          name: {type: 'string', description: '목록에 보일 짧은 이름 (비우면 task 앞부분)'},
          everyMinutes: {type: 'integer', description: `확인 간격(분) ${EVERY_MIN}~${EVERY_MAX}`},
          time: {type: 'string', description: '처음 확인할 시각 HH:MM (한국 시간)'},
          days: {type: 'integer', description: `지켜보는 기간(일) 1~${DAYS_MAX}, 0이면 끌 때까지`},
          repeat: {type: 'boolean', description: '알린 뒤에도 계속 지켜봄'},
        },
        required: ['task'],
        additionalProperties: false,
      },
      // talk.conversationId: 부탁받은 대화(기록용 — 알림 글은 언제나 하루 비서 대화에)
      run: async ({args, account, talk}) => ({ok: true, ...brief(service.create(account, args, {conversationId: talk?.conversationId || null}))}),
    },
    {
      name: 'watch_list',
      readOnly: true,
      prefetch: watchPrefetch,
      description: '사용자가 걸어 둔 모니터링 목록: id, 이름, 내용(task), 보는 곳(look), 간격, 끝나는 날, 다음 확인 때(꺼져 있으면 off와 까닭 why), 마지막으로 확인한 결과(last). 모니터링을 고치거나 지우기 전에, 또는 지금 어떤지 물을 때 씁니다.',
      input: {type: 'object', properties: {}, additionalProperties: false},
      run: async ({account}) => {
        const {items, limits} = service.list(account);
        return {watches: items.map(brief), max: limits.count};
      },
    },
    {
      name: 'watch_update',
      description: '모니터링을 고치거나 켜고 끕니다. id는 schedule_watch_list에서. 준 것만 바뀝니다(days를 주면 기간을 지금부터 다시 셈, time을 주면 그 시각부터). 고치거나 enabled: true로 켜면 곧바로 한 번 확인합니다 — 로그인이 필요해 멈춘 모니터링은 사용자가 로그인한 뒤 enabled: true로 다시 켤 수 있습니다. 알리고 꺼진(목표를 이룬) 모니터링은 고쳐도 꺼진 채로 있고, enabled: true를 줄 때만 다시 지켜봅니다.',
      input: {
        type: 'object',
        properties: {
          id: {type: 'string'},
          enabled: {type: 'boolean', description: '켜기(true)·끄기(false)'},
          task: {type: 'string'},
          look: {type: 'string', enum: LOOKS},
          name: {type: 'string'},
          everyMinutes: {type: 'integer'},
          time: {type: 'string'},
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
      description: '모니터링을 지웁니다. id는 schedule_watch_list에서.',
      input: {type: 'object', properties: {id: {type: 'string'}}, required: ['id'], additionalProperties: false},
      run: async ({args, account}) => service.remove(account, args),
    },
  ];
}
