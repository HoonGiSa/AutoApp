import {canUse} from '../../core/auth/access.mjs';
import {clockText, FEATURE} from './service.mjs';
import {dayOf, kstDate, occurrences} from './recur.mjs';

// 일정 알림: 1분마다 '알릴 때가 된' 회차를 찾아 휴대폰 알림(웹 푸시)으로 보냅니다.
// 알림 시각 = 회차 시작 - minutes분 (종일 일정은 첫날 0시 기준이라 -540 = 당일 오전 9시).
// 서버가 꺼져 있던 동안의 알림은 10분 안의 것만 늦게라도 보내고, 회차마다 한 번만(last_sent_for).

export const CHECK_MS = 60 * 1000;
const CATCH_UP_MS = 10 * 60 * 1000;

// '1시간 뒤 · 오후 3:00 · 을지로 연세치과', '내일 · 종일'
export function reminderBody(event, at, sentAt) {
  let when;
  if (event.allDay) {
    const days = dayOf(at) - dayOf(sentAt);
    when = [days <= 0 ? '오늘' : days === 1 ? '내일' : days === 2 ? '모레' : `${days}일 뒤 (${kstDate(at).slice(5).replace('-', '/')})`, '종일'];
  } else {
    const minutes = Math.round((at - sentAt) / 60e3);
    const relative = minutes <= 0 ? '지금' : minutes < 60 ? `${minutes}분 뒤` : minutes < 24 * 60 && minutes % 60 === 0 ? `${minutes / 60}시간 뒤`
      : minutes < 24 * 60 ? `${Math.floor(minutes / 60)}시간 ${minutes % 60}분 뒤` : dayOf(at) - dayOf(sentAt) === 1 ? '내일' : `${dayOf(at) - dayOf(sentAt)}일 뒤`;
    when = [relative, clockText(at)];
  }
  return [...when, event.place].filter(Boolean).join(' · ');
}

export function createReminders({store, accounts, notify, now = () => Date.now(), log = console}) {
  let last = now() - CATCH_UP_MS;
  let timer = null;

  async function tick() {
    const t = now();
    const from = last;
    last = t;
    let sent = 0;
    for (const reminder of store.activeReminders()) {
      const offset = reminder.minutes * 60e3;
      // 알림 시각이 (from, t]인 회차 = 시작이 (from + offset, t + offset]
      const due = occurrences(reminder.event, from + offset, t + offset + 1)
        .filter(at => at > from + offset && at <= t + offset && at > (reminder.lastSentFor ?? -Infinity));
      if (!due.length) continue;
      const at = due.at(-1);
      store.markReminderSent(reminder.event.id, reminder.userId, reminder.minutes, at);
      if (!canUse(accounts.get(reminder.userId), FEATURE)) continue;
      sent += 1;
      Promise.resolve(notify(reminder.userId, {
        title: reminder.event.title,
        body: reminderBody(reminder.event, at, t),
        url: `/calendar/?d=${kstDate(at)}`,
        tag: `cal-${reminder.event.id}-${at}`,
      })).catch(error => log.error?.(`일정 알림 실패: ${error.message}`));
    }
    return sent;
  }

  return {
    tick,
    start() {
      if (timer) return;
      timer = setInterval(() => { tick().catch(error => log.error?.(`일정 알림 확인 실패: ${error.message}`)); }, CHECK_MS);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
  };
}
