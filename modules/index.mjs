import {fileURLToPath} from 'node:url';
import {fetchJson} from '../core/upstream.mjs';
import {createCalendarModule} from './calendar/index.mjs';
import {createScheduleModule} from './schedule/index.mjs';
import {createTransitModule} from './transit/index.mjs';
import {createWeatherModule} from './weather/index.mjs';

// 하루에 들어가는 기능 모듈 목록입니다.
// 새 기능을 추가하려면 modules/<이름>/index.mjs를 만들고 아래 목록에 한 줄 추가합니다.
// 목록에서 빼면 그 기능의 API와 메인 화면 항목이 함께 사라집니다.
// DB가 필요한 기능(캘린더·예약)은 실제 서버가 db·accounts·notify를 넘길 때만 켭니다 (테스트용 기본 앱에는 없음).
//   accounts: {get(id), list()} 하루 계정 찾기, notify(userId, message): 휴대폰 알림 (core/push.mjs)
// 대중교통 경로 저장 파일(ODsay 하루 30회 아끼기): 실제 서버(db가 있을 때)만, 위치는 HARU_ROUTE_CACHE_FILE로 바꿀 수 있음
const ROUTE_CACHE_FILE = fileURLToPath(new URL('../data/route-cache.json', import.meta.url));

export function createModules({env = process.env, db = null, accounts = null, notify = null} = {}) {
  return [
    createTransitModule({env, fetchJson, cacheFile: db ? env.HARU_ROUTE_CACHE_FILE || ROUTE_CACHE_FILE : null}),
    createWeatherModule({env, fetchJson}),
    ...(db && accounts ? [createCalendarModule({env, db, fetchJson, accounts, notify}), createScheduleModule({db, accounts, notify})] : []),
  ];
}
