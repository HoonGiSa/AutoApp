import {CHECK_MS, createScheduleService} from './service.mjs';
import {createScheduleStore} from './store.mjs';
import {scheduleTools} from './tools.mjs';

// 예약 모듈: 때 맞춰 휴대폰 알림. 하루에게 글이나 음성으로 걸거나("20분 뒤에 ~ 알려 줘") 화면(/schedule/)의 '새 예약'으로 만들고, 화면에서 보고 끄고 지웁니다.
// 때는 하루 서버가 재고(20초마다 확인), 알림은 코드가 바로 보냅니다(AI를 거치지 않음). 오픈클로의 자동 실행은 쓰지 않습니다.
// API 주소는 /api/schedule/<path>. DB가 있어야 하므로 실제 서버(createServerApp)에서만 켭니다.

export function createScheduleModule({db, accounts, notify, now = () => Date.now(), log = console}) {
  const store = createScheduleStore(db);
  const service = createScheduleService({store, accounts, notify, now, log});
  let timer = null;

  return {
    id: 'schedule',
    name: '예약',
    description: '하루에게 말로 걸어 두는 때 맞춤 알림',
    page: '/schedule/',
    hue: 'mint',
    icon: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 2"/><path d="M5 4 2.5 6.5M19 4l2.5 2.5"/>',
    tools: scheduleTools({service, now}),
    // 계정을 완전히 지울 때 (core/account-store.mjs deleteAccount의 같은 트랜잭션 안)
    removeUser: userId => store.removeUser(userId),
    // 서버가 켜질 때 (테스트는 service.tick을 직접 부름)
    start() {
      if (timer) return;
      timer = setInterval(() => { service.tick().catch(error => log.error?.(`예약 확인 실패: ${error.message}`)); }, CHECK_MS);
      timer.unref?.();
    },
    service,
    routes: [
      {method: 'GET', path: 'list', handle: ({account}) => service.list(account)},
      // 화면의 '새 예약'. 하루 도구(schedule_add)와 같은 규칙·검사
      {method: 'POST', path: 'create', handle: ({body, account}) => service.create(account, body || {})},
      {method: 'POST', path: 'update', handle: ({body, account}) => service.update(account, body || {})},
      {method: 'POST', path: 'toggle', handle: ({body, account}) => service.setEnabled(account, body || {})},
      {method: 'POST', path: 'delete', handle: ({body, account}) => service.remove(account, body || {})},
    ],
  };
}
