// 미니앱을 가둬 돌리는 틀과 창구 (시제품). 규칙은 core/hunbis/mini.mjs 맨 위 참고.
// 미니앱은 이 창구로만 하루와 이야기합니다: load·save(자기 데이터), look(정해 둔 하루 자료 보기). 그 밖의 부름은 거절.
import {getJson, postJson} from '/api.js';
import {dateOfDay, dayLabel, spanDays, todayNum} from '/calendar/dates.js';

const CALLS_PER_MINUTE = 120; // 고장 난 미니앱이 서버를 쉬지 않고 부르지 않게

// 미니앱에 보여 줘도 되는 하루 자료. 꼭 필요한 것만 골라서 줌
const LOOKS = {
  async calendar() {
    const today = todayNum();
    const {events} = await getJson(`/api/calendar/events?from=${dateOfDay(today)}&to=${dateOfDay(today + 6)}`);
    return events.slice(0, 20).map(event => ({title: event.title, day: dayLabel(Math.max(spanDays(event)[0], today), {short: true})}));
  },
};

export function openMini(place, app, {onLeave = () => {}} = {}) {
  const frame = document.createElement('iframe');
  frame.className = 'mini-frame';
  frame.title = '미니앱';
  frame.setAttribute('sandbox', 'allow-scripts allow-forms');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('allow', '');
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  frame.src = `/api/mini/lab/frame?${new URLSearchParams({app, theme})}`;

  const calls = {
    load: async () => (await getJson(`/api/mini/lab/data?${new URLSearchParams({app})}`)).value,
    save: async value => { await postJson('/api/mini/lab/data', {app, value}); return true; },
    look: async what => {
      if (!Object.hasOwn(LOOKS, String(what))) throw new Error('이 미니앱에 허락하지 않은 자료예요.');
      return LOOKS[what]();
    },
  };
  let times = [];
  async function onMessage(event) {
    if (event.source !== frame.contentWindow || event.data?.haru !== 1) return; // 이 틀에서 온 말만
    const {id, call, arg} = event.data;
    const answer = result => frame.contentWindow?.postMessage({haru: 1, id, ...result}, '*'); // 틀에는 출처가 없어 받는 곳을 적을 수 없음 (보낸 창에만 감)
    try {
      const now = Date.now();
      times = times.filter(at => now - at < 60000);
      if (times.length >= CALLS_PER_MINUTE) throw new Error('너무 자주 불렀어요. 잠시 후 다시 해 주세요.');
      times.push(now);
      if (!Object.hasOwn(calls, String(call))) throw new Error('할 수 없는 일이에요.');
      answer({ok: true, value: await calls[call](arg)});
    } catch (error) {
      answer({ok: false, error: error.message});
    }
  }
  // 틀이 바깥 주소로 나가려다 막히면 부모 화면에 알려 옴 → 틀은 빈 화면이 되므로 다시 엶
  function onViolation(event) {
    if (/^(frame-src|child-src|default-src)/.test(event.effectiveDirective || event.violatedDirective)) onLeave();
  }
  addEventListener('message', onMessage);
  document.addEventListener('securitypolicyviolation', onViolation);
  place.replaceChildren(frame);
  return {close() {
    removeEventListener('message', onMessage);
    document.removeEventListener('securitypolicyviolation', onViolation);
    frame.remove();
  }};
}
