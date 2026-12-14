import {createBriefingService} from './briefing-service.mjs';
import {createBriefingStore} from './briefing-store.mjs';
import {briefingTools} from './briefing-tools.mjs';
import {CHECK_MS, createScheduleService} from './service.mjs';
import {createNudge, nudgeTools} from './nudge.mjs';
import {createPause} from './pause.mjs';
import {createScheduleStore} from './store.mjs';
import {scheduleTools} from './tools.mjs';
import {createWatchService} from './watch-service.mjs';
import {createWatchStore} from './watch-store.mjs';
import {watchTools} from './watch-tools.mjs';

// 예약 모듈: 때 맞춰 휴대폰 알림. 하루에게 글이나 음성으로 걸거나("20분 뒤에 ~ 알려 줘") 화면(/schedule/)의 '새 예약'으로 만들고, 화면에서 보고 끄고 지웁니다.
// 때는 하루 서버가 재고(20초마다 확인), 알림은 코드가 바로 보냅니다(AI를 거치지 않음). 오픈클로의 자동 실행은 쓰지 않습니다.
// 예약은 두 가지: 알림(저장한 글 그대로 — service.mjs·store.mjs·tools.mjs)과 브리핑(때가 되면 하루에게 물어 답을 알림 — briefing-*.mjs, 표도 따로).
// 감시(정한 간격마다 뒤에서 확인만 하고 알릴 일이 생겼을 때만 알림 — watch-*.mjs, 표도 따로). 확인하는 함수는 server.mjs가 setWatcher로 넣습니다(core/hunbis/watch.mjs).
// 먼저 챙기기(켜 둔 계정만, 정한 때에 하루가 스스로 살펴보고 알릴 것이 있을 때만 알림 — nudge.mjs). 묻는 함수는 server.mjs가 setNudger로 넣습니다(core/hunbis/nudge.mjs).
// 브리핑이 하루에게 묻는 함수는 server.mjs가 setBriefer로 넣습니다(core/hunbis/briefing.mjs).
// API 주소는 /api/schedule/<path> (브리핑은 /api/schedule/briefing/<path>). DB가 있어야 하므로 실제 서버(createServerApp)에서만 켭니다.

export function createScheduleModule({db, accounts, notify, now = () => Date.now(), log = console, wait}) {
  const store = createScheduleStore(db);
  const pause = createPause({db, now});
  const service = createScheduleService({store, accounts, notify, now, log, paused: pause.paused});
  const briefingStore = createBriefingStore(db);
  const briefings = createBriefingService({store: briefingStore, accounts, notify, now, log, paused: pause.paused, ...(wait ? {wait} : {})});
  const watchStore = createWatchStore(db);
  const watches = createWatchService({store: watchStore, accounts, notify, now, log, paused: pause.paused});
  const nudge = createNudge({db, accounts, now, log, paused: pause.paused, ...(wait ? {wait} : {})});
  let timer = null;

  return {
    id: 'schedule',
    name: '예약',
    description: '때 맞춰 받는 알림과 하루 브리핑',
    page: '/schedule/',
    hue: 'mint',
    icon: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 2"/><path d="M5 4 2.5 6.5M19 4l2.5 2.5"/>',
    tools: [...scheduleTools({service, now, pause}), ...briefingTools({service: briefings}), ...watchTools({service: watches}), ...nudgeTools({nudge})],
    // 계정을 완전히 지울 때 (core/account-store.mjs deleteAccount의 같은 트랜잭션 안)
    removeUser: userId => { store.removeUser(userId); briefingStore.removeUser(userId); watchStore.removeUser(userId); },
    // 서버가 켜질 때 (테스트는 service.tick을 직접 부름)
    start() {
      if (timer) return;
      timer = setInterval(() => {
        service.tick().catch(error => log.error?.(`예약 확인 실패: ${error.message}`));
        briefings.tick().catch(error => log.error?.(`브리핑 확인 실패: ${error.message}`));
        watches.tick().catch(error => log.error?.(`감시 확인 실패: ${error.message}`));
        nudge.tick().catch(error => log.error?.(`먼저 챙기기 확인 실패: ${error.message}`));
      }, CHECK_MS);
      timer.unref?.();
    },
    service,
    briefings,
    pause,
    watches,
    setBriefer: fn => briefings.setBriefer(fn),
    setWatcher: fn => watches.setWatcher(fn),
    nudge,
    setNudger: fn => nudge.setNudger(fn),
    routes: [
      {method: 'GET', path: 'list', handle: ({account}) => service.list(account)},
      // 화면의 '새 예약'. 하루 도구(schedule_add)와 같은 규칙·검사
      {method: 'POST', path: 'create', handle: ({body, account}) => service.create(account, body || {})},
      {method: 'POST', path: 'update', handle: ({body, account}) => service.update(account, body || {})},
      {method: 'POST', path: 'toggle', handle: ({body, account}) => service.setEnabled(account, body || {})},
      {method: 'POST', path: 'delete', handle: ({body, account}) => service.remove(account, body || {})},
      // 전부 멈춤: 알림·브리핑을 한 번에 멈추고 다시 켬 (계정별)
      {method: 'GET', path: 'pause', handle: ({account}) => ({paused: pause.paused(account.id)})},
      {method: 'POST', path: 'pause', handle: ({body, account}) => pause.set(account.id, body?.paused === true)},
      // 브리핑 (하루 권한이 없으면 list는 allowed: false, 나머지는 403)
      {method: 'GET', path: 'briefing/list', handle: ({account}) => briefings.list(account)},
      {method: 'POST', path: 'briefing/create', handle: ({body, account}) => briefings.create(account, body || {})},
      {method: 'POST', path: 'briefing/update', handle: ({body, account}) => briefings.update(account, body || {})},
      {method: 'POST', path: 'briefing/toggle', handle: ({body, account}) => briefings.setEnabled(account, body || {})},
      {method: 'POST', path: 'briefing/delete', handle: ({body, account}) => briefings.remove(account, body || {})},
      // 감시 (만드는 것은 하루에게 말로 — 하루 도구 schedule_watch_add. 화면은 보고 켜고 끄고 지움)
      {method: 'GET', path: 'watch/list', handle: ({account}) => watches.list(account)},
      {method: 'POST', path: 'watch/toggle', handle: ({body, account}) => watches.setEnabled(account, body || {})},
      {method: 'POST', path: 'watch/delete', handle: ({body, account}) => watches.remove(account, body || {})},
      // 먼저 챙기기: 켜고 끄기·시각, 지금 한 번 살펴보기
      {method: 'GET', path: 'nudge', handle: ({account}) => nudge.get(account)},
      {method: 'POST', path: 'nudge', handle: ({body, account}) => nudge.set(account, body || {})},
      {method: 'POST', path: 'nudge/try', handle: ({body, account}) => nudge.tryNow(account, body || {})},
    ],
  };
}
