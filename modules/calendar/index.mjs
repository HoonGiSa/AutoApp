import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHolidayService} from './holidays.mjs';
import {createReminders} from './reminders.mjs';
import {createCalendarService, COLORS, COLOR_NAMES} from './service.mjs';
import {createCalendarStore} from './store.mjs';
import {calendarTools} from './tools.mjs';

// 캘린더 모듈: 캘린더 여러 개(내 캘린더 + 하루 계정끼리 공유), 일정(종일·반복·장소·메모·색), 사람별 알림, 공휴일·음력.
// API 주소는 /api/calendar/<path>. DB가 있어야 하므로 실제 서버(createServerApp)에서만 켭니다.
// 공휴일: 한국천문연구원 특일 정보 (공공데이터포털, KMA_API_KEY와 같은 키 — 활용 신청 필요)
// 음력: lunar-data.mjs (천문연구원 음양력 정보로 한 번 만든 표, scripts/calendar-lunar-data.mjs)
//
// accounts: {get(id), list()} 하루 계정 찾기 (초대·이름 표시), notify(userId, {title, body, url, tag}): 휴대폰 알림

const HOLIDAYS_FILE = fileURLToPath(new URL('../../data/calendar-holidays.json', import.meta.url));

export function createCalendarModule({env = process.env, db, fetchJson, accounts, notify, now = () => Date.now(), holidaysFile = env.HARU_HOLIDAYS_FILE || HOLIDAYS_FILE, log = console}) {
  const store = createCalendarStore(db);
  const holidays = createHolidayService({env, fetchJson, file: holidaysFile ? join(holidaysFile) : null, now, log});
  const service = createCalendarService({store, accounts, notify, holidays, now, log});
  const reminders = createReminders({store, accounts, notify, now, log});

  const post = fn => ({body, account}) => fn(account, body || {});
  const list = value => (value ? value.split(',').filter(Boolean) : null);

  return {
    id: 'calendar',
    name: '캘린더',
    description: '내 일정과 가족·함께 보는 공유 캘린더, 공휴일·음력',
    page: '/calendar/',
    hue: 'peach',
    icon: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M8 14h2M14 14h2M8 17h2"/>',
    widgets: [
      {type: 'upcoming', name: '다가오는 일정', description: '오늘과 앞으로 며칠 동안의 일정'},
    ],
    tools: calendarTools({service, now}),
    // 계정을 완전히 지울 때 (core/account-store.mjs deleteAccount의 같은 트랜잭션 안)
    removeUser: userId => store.removeUser(userId),
    // 서버가 켜질 때 (테스트는 tick을 직접 부름)
    start: () => reminders.start(),
    reminders,
    service,
    routes: [
      {method: 'GET', path: 'calendars', handle: ({account}) => ({...service.overview(account), colors: COLORS, colorNames: COLOR_NAMES})},
      {method: 'GET', path: 'people', handle: ({account}) => service.people(account)},
      {method: 'POST', path: 'calendars/create', handle: post(service.createCalendar)},
      {method: 'POST', path: 'calendars/update', handle: post(service.updateCalendar)},
      {method: 'POST', path: 'calendars/delete', handle: post(service.deleteCalendar)},
      {method: 'POST', path: 'calendars/leave', handle: post(service.leaveCalendar)},
      {method: 'POST', path: 'calendars/invite', handle: post(service.invite)},
      {method: 'POST', path: 'calendars/member', handle: post(service.setMember)},
      {method: 'POST', path: 'invites/answer', handle: post(service.answerInvite)},
      // ?from=YYYY-MM-DD&to=YYYY-MM-DD[&calendars=id,id]
      {method: 'GET', path: 'events', handle: ({url, account}) => service.events(account, {
        from: url.searchParams.get('from'), to: url.searchParams.get('to'), calendarIds: list(url.searchParams.get('calendars')),
      })},
      {method: 'GET', path: 'search', handle: ({url, account}) => service.search(account, url.searchParams.get('q') || '')},
      {method: 'POST', path: 'events/save', handle: post(service.saveEvent)},
      {method: 'POST', path: 'events/delete', handle: post(service.deleteEvent)},
    ],
  };
}
