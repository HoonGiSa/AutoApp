// 하루 음성: 따로 홈 화면에 설치하는 음성 전용 앱 (/voice/, 자기 manifest). 열면 바로 음성 대화를 시작합니다.
// 왜 따로: 웹앱은 손으로 열었는지 말로 열었는지 알 수 없어서, 말로 열 때만 쓰는 문을 하나 더 둠
//   → "하이 빅스비, 하루 음성 열어 줘" = 말로만 대화. 하루 앱(손으로 여는 쪽)은 그대로.
// 누르지 않고 마이크·소리를 켜는 것은 브라우저가 정함(안드로이드 크롬 설치 앱은 허용, 아이폰은 막아서 버튼을 눌러야 함 → 아이폰은 시리 단축어).
// 대화는 하루 메신저와 같은 API(/api/hunbis/send, voice: true)라 하루 탭 대화 목록에 남습니다. 열 때마다 새 대화.
import {toast} from '/shell.js';
import {createVoice, voiceSupported} from '/hunbis/voice.js';
import {migrateOldPrefs} from '/hunbis/prefs.js';

migrateOldPrefs(); // 예전에 이 기기에만 두던 대화방 설정 값을 계정 값으로 (실시간 대화 켜기·목소리·소리 크기는 계정을 따라감)

const GREETING = '네, 말씀하세요.'; // 열렸다는 걸 소리로 알림 (화면을 안 보고 말로 열기 때문)
const note = document.getElementById('voice-note');
const again = document.getElementById('voice-again');
let conversation = null; // 이 앱을 켜 둔 동안은 같은 대화에 이어짐

// 이 화면이 보이는지 서버에 알림(하루 탭과 같은 주소): 말로 듣고 있는데 같은 답이 휴대폰 알림으로 또 오지 않게
const reportPresence = (visible = document.visibilityState === 'visible') =>
  navigator.sendBeacon?.('/api/hunbis/presence', new Blob([JSON.stringify({visible})], {type: 'application/json'}));
document.addEventListener('visibilitychange', () => reportPresence());
window.addEventListener('pagehide', () => reportPresence(false));
reportPresence();

// 하루에게 보내고 답(NDJSON)을 끝까지 받음 → {ok, text, error, end}
async function ask(text) {
  reportPresence(); // 오래 이어 말해도 '보고 있음'이 끊기지 않게 (서버는 10분 지나면 안 보는 것으로 봄)
  let response;
  try {
    response = await fetch('/api/hunbis/send', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({conversation, text, files: [], voice: true})});
  } catch {
    return {ok: false, error: '하루 서버에 닿지 못했어요. 테일스케일이 켜져 있는지 확인해 주세요.'};
  }
  if (response.status === 401) { location.href = '/login/?next=/voice/'; return {ok: false, error: '로그인이 필요해요.'}; }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    return {ok: false, error: data.error || '보내지 못했어요.'};
  }
  let outcome = {ok: false, error: '답을 받지 못했어요.'};
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, {stream: true});
      let cut;
      while ((cut = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, cut).trim();
        buffer = buffer.slice(cut + 1);
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.type === 'start') conversation = event.conversation.id;
        else if (event.type === 'done') outcome = {ok: true, text: event.reply.text, end: event.end === true};
        else if (event.type === 'error') outcome = {ok: false, error: event.error};
      }
    }
  } catch { /* 연결이 끊김: 서버는 답을 저장하지만 여기선 못 읽음 */ }
  return outcome;
}

const wake = () => { fetch('/api/hunbis/wake', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'}).catch(() => {}); };

if (!voiceSupported) {
  note.textContent = '이 브라우저는 음성 대화를 지원하지 않아요. 크롬으로 열어 주세요.';
  again.hidden = true;
} else {
  const voice = createVoice({
    sheet: document.getElementById('voice-sheet'),
    orb: document.getElementById('voice-orb'),
    status: document.getElementById('voice-status'),
    said: document.getElementById('voice-said'),
    endButton: document.getElementById('voice-end'),
    ask, toast, wake,
  });
  again.addEventListener('click', () => voice.start());
  // 열자마자, 그리고 켜 둔 앱으로 돌아올 때마다(말로 다시 열었을 때) 바로 듣기
  const auto = () => { if (!document.hidden && !voice.active) voice.start({auto: true, greeting: GREETING}); };
  document.addEventListener('visibilitychange', auto);
  auto();
}
