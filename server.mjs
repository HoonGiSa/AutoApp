import http from 'node:http';
import {dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createApp} from './core/app.mjs';
import {createAuth} from './core/auth/routes.mjs';
import {createHunbisAutoSync} from './core/hunbis/auto-sync.mjs';
import {createBriefer} from './core/hunbis/briefing.mjs';
import {gatewaySettings} from './core/hunbis/gateway.mjs';
import {createProgress} from './core/hunbis/progress.mjs';
import {createWatcher} from './core/hunbis/watch.mjs';
import {createWork} from './core/hunbis/work.mjs';
import {createMemory} from './core/hunbis/memory.mjs';
import {createMail} from './core/mail/service.mjs';
import {createBrowserView} from './core/hunbis/browser-view.mjs';
import {createMcpRoutes, toolsMark, userDataReader} from './core/hunbis/mcp.mjs';
import {createMessengerRoutes} from './core/hunbis/messenger.mjs';
import {createExplore} from './core/hunbis/explore.mjs';
import {createRecall} from './core/hunbis/recall.mjs';
import {createTalk} from './core/hunbis/talk.mjs';
import {createUsage} from './core/hunbis/usage.mjs';
import {createMini} from './core/hunbis/mini.mjs';
import {createMiniTry} from './core/hunbis/mini-try.mjs';
import {createPrefetcher} from './core/hunbis/prefetch.mjs';
import {createSessionForget} from './core/hunbis/forget-session.mjs';
import {createSiriRoutes} from './core/hunbis/siri.mjs';
import {createWidgetRoutes} from './core/widget.mjs';
import {createLocationRoutes} from './core/location.mjs';
import {createSettingsStore} from './core/settings-store.mjs';
import {createEdgeSpeaker, createOpenclawSpeaker, createSpeechRoutes} from './core/hunbis/speech.mjs';
import {createPush} from './core/push.mjs';
import {backupDb, DEFAULT_DB_PATH, openDb, schemaVersion} from './core/db.mjs';
import {createModules} from './modules/index.mjs';
import {createPause} from './modules/schedule/pause.mjs';
import {TRIPS_KEY} from './modules/transit/commute.mjs';

// 하루(AutoApp) 진입점입니다.
// `npm start`로 실행하면 HOST:PORT(기본 127.0.0.1:4317)에서 서버를 엽니다 (운영: 미니PC).
// 기본 내보내기(요청 처리 함수)와 api는 테스트·진단 도구가 서버를 띄우지 않고 씁니다.
// DB와 로그인은 서버를 실제로 켤 때만 엽니다 (테스트가 data/haru.db를 만들지 않도록).
// 그래서 기본 내보내기는 로그인 없는 앱이고, 실제 서버(startServer)는 DB·로그인을 붙인 앱을 씁니다.

const app = createApp({modules: createModules()});
const BACKUP_CHECK_MS = 6 * 60 * 60 * 1000; // 6시간마다 확인, 하루 한 번만 실제 복사

export const api = app.api;
export default app.handler;

// DB를 열어 구조를 최신으로 맞추고, 하루 한 번 data/backups/에 복사본을 만듭니다.
export function startDatabase(path = process.env.HARU_DB_PATH || DEFAULT_DB_PATH) {
  const db = openDb(path);
  console.log(`DB 준비: ${path} (구조 버전 ${schemaVersion(db)})`);
  const backupDir = join(dirname(path), 'backups');
  const backup = () => {
    try {
      const result = backupDb(db, backupDir);
      if (result.created) console.log(`DB 백업: ${result.file}`);
    } catch (error) {
      console.error(`DB 백업 실패: ${error.message}`);
    }
  };
  backup();
  setInterval(backup, BACKUP_CHECK_MS).unref();
  return db;
}

// DB를 붙인 실제 앱: 구글 로그인(.env의 GOOGLE_CLIENT_ID·GOOGLE_CLIENT_SECRET·HARU_ADMIN_EMAIL가 모두 있으면 켜짐)
export function createServerApp(db, env = process.env) {
  // 백그라운드 알림(웹 푸시): 하루 답이 끝났을 때 앱 밖이면 휴대폰에 알림, 캘린더 일정 알림
  const push = createPush({db, env});
  // 기능 모듈. 캘린더는 하루 계정 찾기(초대·이름)와 알림을 씀 — auth는 아래에서 만들므로 부를 때 찾음
  let auth = null;
  const accounts = {get: id => auth.store.getAccount(id), list: () => auth.store.listAccounts().filter(a => a.status === 'active')};
  const modules = createModules({env, db, accounts, notify: push.notifyUser});
  // 관리자가 권한을 바꾸면 하루 비서 에이전트·하루 도구 연결을 자동으로 맞춤 (오픈클로가 있는 미니서버에서만)
  let mark = '';
  const autoSync = createHunbisAutoSync({env, extraEnv: () => ({HARU_TOOLS_MARK: mark})});
  // 하루 메신저(하루 탭): 대화 저장, 첨부 파일(data/uploads/), 오픈클로에 묻고 답 흘려보내기
  const forget = createSessionForget({env});
  // 미리 챙기기: 질문에 맞는 하루 기능 자료(날씨·교통…)를 먼저 받아 질문과 함께 보냄 (도구의 prefetch, core/hunbis/prefetch.mjs)
  const prefetch = createPrefetcher({db, modules});
  // 하루 비서 대화(계정마다 하나, 고정)의 기억: 사용자가 계속 지키라고 한 것을 적어 두고 그 대화에 매번 붙여 보냄 (core/hunbis/memory.mjs)
  const memory = createMemory({db});
  // 메일(지메일·네이버 메일, IMAP): 설정 › 메일에서 연결, 하루 도구로 찾기·읽기·정리·보내기 (core/mail/service.mjs)
  const mail = createMail({db, env});
  const messenger = createMessengerRoutes({db, env, memory, forgetSession: forget.forget, notify: push.notifyUser, prefetch});
  // 시리 단축어로 하루에게 묻기 (/api/hunbis/ask, 시리 전용 토큰)
  const siri = createSiriRoutes({db, messenger});
  // 브리핑 예약: 때가 되면 예약 모듈이 하루에게 대신 물음 (core/hunbis/briefing.mjs)
  modules.find(m => m.id === 'schedule')?.setBriefer(createBriefer({messenger, prefetch}));
  // 뒤 작업: 하루가 오래 걸리는 일을 시작하면 일꾼 비서에게 시키고, 끝나면 그 대화에 결과를 올림 (core/hunbis/work.mjs)
  const work = createWork({messenger, env, forgetSession: forget.forget, onLoginWall: (userId, url) => view.loginWall(userId, url), onMailKey: (account, key) => mail.connect(account, key), mailBoxes: account => mail.listBoxes(account).accounts.length,
    progress: env.HARU_WORK_STEPS === '0' ? null : createProgress({settings: gatewaySettings(env)})}); // 작업 카드의 진행 단계 (게이트웨이 WebSocket, 읽기만) // view는 아래에서 만듦(작업이 끝날 때 불림)
  // 모니터링: 때가 되면 예약 모듈이 확인만 시키고(웹사이트는 일꾼에게, 하루 앱 안의 내 자료는 하루에게 보는 도구만 쓰는 차례로), 알릴 일이 있을 때만 걸어 둔 대화에 올림 (core/hunbis/watch.mjs)
  modules.find(m => m.id === 'schedule')?.setWatcher(createWatcher({messenger, work, prefetch}));
  // 미니앱: 하루에게 말로 만드는 작은 앱 (core/hunbis/mini.mjs). 만들기는 뒤 작업과 같은 카드·알림을 씀
  const mini = createMini({db, env, accounts, notify: push.notifyUser, devices: userId => push.store.listFor(userId).length, paused: createPause({db}).paused, modules, userData: userId => userDataReader(createSettingsStore(db), userId), work, messenger, tester: createMiniTry({env}), forgetSession: forget.forget});
  // 하루 목소리: 음성 대화 답을 읽은 소리 파일 (/api/hunbis/speech). 계정이 고른 목소리(인준·선희·현수)로 직접 읽기 먼저, 안 되면 오픈클로 읽어 주기(인준), 그것도 안 되면 미니서버 윈도우 한국어 음성
  const speech = createSpeechRoutes({edge: createEdgeSpeaker({env}), speaker: createOpenclawSpeaker({env}), settings: createSettingsStore(db)});
  // 휴대폰 홈 화면 위젯(아이폰 Scriptable)이 읽는 캘린더 주소 (/api/widget/calendar, 위젯 전용 토큰)
  const widget = createWidgetRoutes({db, calendar: modules.find(m => m.id === 'calendar')});
  // 폰의 위치 앱(OwnTracks)이 집·회사를 드나들 때 알려 주는 주소 (/api/location/owntracks, 위치 전용 토큰, 좌표는 저장 안 함)
  // 출발·환승 때 길 안내 알림: 위치 사건 → 대중교통 모듈이 알림을 만들고(modules/transit/commute.mjs) 여기서 보냄
  const transit = modules.find(m => m.id === 'transit');
  const userSettings = createSettingsStore(db);
  const location = createLocationRoutes({
    db, notify: push.notifyUser,
    onEvent: async ({account, event, prefs, recent, receivedAt}) => {
      if (!transit?.commute || prefs?.guide !== true) return;
      const started = Date.now();
      const notices = await transit.commute.notices({event, trips: userDataReader(userSettings, account.id)(TRIPS_KEY), prefs, recent, receivedAt});
      for (const notice of notices) await push.notifyUser(account.id, notice);
      if (notices.length) console.log(`길 안내 알림: ${event.kind} ${notices.length}건 ${Date.now() - started}ms`); // 장소·경로는 안 남김
    },
  });
  // 계정을 지우면 대화·첨부도 같이 지우고, 하루 동기화가 오픈클로 비서까지 지움
  auth = createAuth({
    db, env, moduleIds: modules.map(m => m.id),
    onAccountChange: () => autoSync.schedule(),
    accountCleanup: [messenger.store.removeUser, push.store.removeUser, location.store.removeUser, mail.removeUser, mini.removeUser, ...modules.map(m => m.removeUser).filter(Boolean)],
    onAccountDelete: removed => messenger.removeUploads(removed.id).catch(error => console.error(`첨부 폴더 삭제 실패: ${error.message}`)),
  });
  console.log(auth.enabled ? '구글 로그인 켜짐' : `구글 로그인 꺼짐 (설정 필요: ${auth.missing.join(', ')})`);
  if (autoSync.enabled) autoSync.schedule(); // 켤 때 한 번: 서버가 꺼져 있는 동안 바뀐 것까지 맞춤
  const cleanup = () => {
    auth.store.deleteExpiredSessions();
    messenger.cleanup().catch(error => console.error(`메신저 정리 실패: ${error.message}`));
  };
  cleanup();
  setInterval(cleanup, BACKUP_CHECK_MS).unref();
  // 기능 모듈이 뒤에서 하는 일 (캘린더 일정 알림)
  for (const module of modules) module.start?.();
  mini.start(); // 미니앱 알림(정해 둔 때, 같이 쓰는 사람이 바꿈)
  // 하루(오픈클로)가 하루 기능을 도구로 쓰는 MCP 서버 (/api/mcp, 기기 토큰)
  // 사이트 로그인 화면 중계: 일꾼 전용 브라우저의 화면을 그 계정에게만 보여 줘 직접 로그인하게 함 (core/hunbis/browser-view.mjs)
  const view = createBrowserView({env, forgetSession: forget.forget});
  // 둘러보기: 하루가 해 줄 수 있는 업무 목록과 이 계정의 준비 상태 (core/hunbis/explore.mjs — 화면·하루 도구·미리 챙기기가 같이 씀)
  const explore = createExplore({db, featureNames: Object.fromEntries(modules.map(m => [m.id, m.name])), mailBoxes: account => mail.listBoxes(account).accounts.length, pushDevices: userId => push.store.listFor(userId).length});
  for (const extra of [mail.toolModule, explore.toolModule, mini.toolModule]) prefetch.add(extra); // 기능 모듈이 아닌 도구의 미리 챙기기
  // 나의 하루: 하루에 연결된 AI(GPT·클로드)의 사용량 한도 (/api/hunbis/usage)
  const usage = createUsage({settings: gatewaySettings(env), env});
  const toolModules = [...modules, work.toolModule, memory.toolModule, createRecall({db}).toolModule, mail.toolModule, explore.toolModule, mini.toolModule];
  mark = toolsMark(toolModules); // 도구가 바뀌었으면 하루 동기화가 오픈클로에 새 목록을 받게 함
  const mcp = createMcpRoutes({db, store: auth.store, modules: toolModules,
    talk: createTalk({messenger, pressedAt: work.pressedAt})}); // 도구 호출이 어느 대화의 어떤 차례에서 왔는지
  return createApp({modules, env, auth, routes: [...mcp, ...messenger.routes, ...work.routes, ...memory.routes, ...explore.routes, ...usage.routes, ...mini.routes, ...mail.routes, ...view.routes, ...push.routes, ...siri, ...speech, ...widget, ...location.routes], passthrough: [view.passthrough]});
}

export function startServer() {
  const serverApp = createServerApp(startDatabase());
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 4317);
  return http.createServer(serverApp.handler).on('upgrade', serverApp.upgrade).listen(port, host, () => {
    console.log(`하루 실행 중: http://${host}:${port}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
