import {fetchJson} from '../core/upstream.mjs';
import {createCalendarModule} from './calendar/index.mjs';
import {createTransitModule} from './transit/index.mjs';
import {createWeatherModule} from './weather/index.mjs';

// 하루에 들어가는 기능 모듈 목록입니다.
// 새 기능을 추가하려면 modules/<이름>/index.mjs를 만들고 아래 목록에 한 줄 추가합니다.
// 목록에서 빼면 그 기능의 API와 메인 화면 항목이 함께 사라집니다.
// DB가 필요한 기능(캘린더)은 실제 서버가 db·accounts·notify를 넘길 때만 켭니다 (테스트용 기본 앱에는 없음).
//   accounts: {get(id), list()} 하루 계정 찾기, notify(userId, message): 휴대폰 알림 (core/push.mjs)
export function createModules({env = process.env, db = null, accounts = null, notify = null} = {}) {
  return [
    createTransitModule({env, fetchJson}),
    createWeatherModule({env, fetchJson}),
    ...(db && accounts ? [createCalendarModule({env, db, fetchJson, accounts, notify})] : []),
  ];
}
