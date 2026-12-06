// 하루 탭 음성 대화: 듣기(브라우저 받아쓰기) → 하루에게 보내기 → 답 읽기(브라우저 읽기) → 다시 듣기.
// 외부 서비스 없이 브라우저 기능(SpeechRecognition·speechSynthesis)만 씁니다. 끝내는 말은 시리 단축어와 같은 규칙(voice-rules.js).
// 아이폰·갤럭시 모두: 처음은 사용자가 누른 버튼 안에서 마이크·소리를 켜야 해서, 조용하면 멈추고 동그라미를 누르면 다시 들어요.
import {BYE_ANSWER, isEndWord, plainText} from '/hunbis/voice-rules.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = Boolean(Recognition && window.speechSynthesis);

const PHASE_TEXT = {
  listening: '듣고 있어요',
  thinking: '하루가 생각하는 중이에요',
  speaking: '하루가 말하는 중이에요 · 누르면 건너뛰기',
  paused: '동그라미를 누르면 들어요',
};

// ask(text) → {ok, text, error}: 하루에게 보내고 답을 끝까지 받음 (hunbis.js의 sendMessage)
export function createVoice({sheet, orb, status, said, endButton, ask, toast}) {
  let active = false;
  let recognition = null;
  let phase = 'paused';

  function setPhase(next, line = '') {
    phase = next;
    sheet.dataset.phase = next;
    status.textContent = PHASE_TEXT[next];
    said.textContent = line;
  }

  // 한국어 목소리 (기기에 내려받은 목소리가 있으면 그것)
  function koreanVoice() {
    const voices = speechSynthesis.getVoices().filter(v => v.lang?.toLowerCase().startsWith('ko'));
    return voices.find(v => v.localService) || voices[0] || null;
  }

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  // 아이폰 주의: cancel() 바로 뒤의 speak()는 소리 없이 넘어갈 때가 있고, 받아쓰기가 마이크를 놓기 전에 읽으면 안 들림
  // → 읽는 중일 때만 cancel하고 잠깐 쉰 뒤 읽음. 2.5초 안에 읽기가 시작되지 않으면 화면에 알림.
  async function speak(text) {
    if (speechSynthesis.speaking || speechSynthesis.pending) {
      speechSynthesis.cancel();
      await sleep(150);
    }
    await sleep(300);
    if (!active) return;
    await new Promise(resolve => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'ko-KR';
      const voice = koreanVoice();
      if (voice) utterance.voice = voice;
      let started = false;
      utterance.onstart = () => { started = true; };
      const silentCheck = setTimeout(() => { if (!started && active) status.textContent = '소리가 나지 않아요 · 무음 모드·음량을 확인해 주세요'; }, 2500);
      // 끝 알림이 안 오는 기기가 있어서 글 길이만큼 지나면 넘어감
      const limit = setTimeout(done, 4000 + text.length * 300);
      function done() { clearTimeout(limit); clearTimeout(silentCheck); resolve(); }
      utterance.onend = utterance.onerror = done;
      speechSynthesis.speak(utterance);
      speechSynthesis.resume?.(); // 멈춘 채로 남아 있는 기기 대비
    });
  }

  // 아이폰 브라우저는 말이 끝나도 받아쓰기가 저절로 끝나지 않거나 끝 알림(onend)이 안 올 때가 있어서,
  // 들은 말이 잠깐 멈추면 직접 끝내고, 끝 알림이 늦으면 기다리지 않고 넘어감
  const QUIET_MS = 1500; // 말이 이만큼 멈추면 다 말한 것으로
  const NO_SPEECH_MS = 8000; // 이만큼 아무 말이 없으면 기다림 상태로
  const END_WAIT_MS = 1000; // 끝내라고 한 뒤 끝 알림을 기다리는 시간
  let finishListening = null; // 동그라미를 눌러 지금까지 들은 말로 보내기

  function listen() {
    if (!active) return;
    setPhase('listening');
    let heard = '';
    let failed = '';
    let done = false;
    let quietTimer = null;
    const rec = new Recognition();
    recognition = rec;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(quietTimer);
      clearTimeout(noSpeechTimer);
      finishListening = null;
      try { rec.abort(); } catch { /* 이미 끝남 */ }
      if (recognition === rec) recognition = null;
      if (!active) return;
      if (failed === 'not-allowed' || failed === 'service-not-allowed') {
        stop('마이크를 쓸 수 없어요. 브라우저나 기기 설정에서 마이크를 허용해 주세요.');
        return;
      }
      const text = heard.trim();
      if (text) handle(text);
      else setPhase('paused'); // 아무 말이 없으면 기다림 (누르면 다시 들음)
    };
    const endSoon = () => {
      try { rec.stop(); } catch { /* 이미 끝남 */ }
      setTimeout(finish, END_WAIT_MS);
    };
    finishListening = endSoon;
    const noSpeechTimer = setTimeout(() => { if (!heard.trim()) finish(); }, NO_SPEECH_MS);

    rec.lang = 'ko-KR';
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = event => {
      heard = [...event.results].map(result => result[0].transcript).join('');
      said.textContent = heard;
      clearTimeout(quietTimer);
      if (event.results[event.results.length - 1].isFinal) endSoon();
      else quietTimer = setTimeout(endSoon, QUIET_MS);
    };
    rec.onerror = event => { failed = event.error; };
    rec.onend = finish;
    try {
      rec.start();
    } catch {
      finish();
    }
  }

  async function handle(text) {
    if (isEndWord(text)) {
      setPhase('speaking', BYE_ANSWER);
      await speak(BYE_ANSWER);
      stop();
      return;
    }
    setPhase('thinking', text);
    const result = await ask(text);
    if (!active) return;
    const answer = result.ok ? plainText(result.text) || '답이 비어 있어요.' : result.error;
    setPhase('speaking', answer);
    await speak(answer);
    if (!active) return;
    if (result.ok) listen();
    else setPhase('paused');
  }

  // 소리 내기 잠금 풀기: 사용자가 누른 순간에 빈 말을 한 번 (아이폰은 그래야 나중에 읽어 줌)
  // 빈 말('')은 아이폰이 무시해 잠금이 안 풀릴 수 있어서, 들리지 않는 짧은 말로
  const unlockSound = () => {
    const silent = new SpeechSynthesisUtterance('네');
    silent.lang = 'ko-KR';
    silent.volume = 0;
    speechSynthesis.speak(silent);
  };

  // 버튼을 누른 순간에 불러야 아이폰이 소리·마이크를 허락함
  function start() {
    if (active) return;
    open();
    unlockSound();
    listen();
  }

  // 시트만 열고 기다림 (앱 바로가기로 열었을 때, 누르기 전엔 마이크를 켤 수 없음)
  function open() {
    if (active) return;
    active = true;
    sheet.showModal();
    setPhase('paused');
  }

  function stop(message) {
    if (!active) return;
    active = false;
    try { recognition?.abort(); } catch { /* 이미 끝남 */ }
    recognition = null;
    finishListening = null;
    try { speechSynthesis.cancel(); } catch { /* 읽는 중 아님 */ }
    if (sheet.open) sheet.close();
    if (message) toast(message);
  }

  orb.addEventListener('click', () => {
    if (phase === 'paused') { unlockSound(); listen(); }
    else if (phase === 'listening') finishListening?.(); // 지금까지 들은 말로 바로 보내기
    else if (phase === 'speaking') speechSynthesis.cancel(); // 읽기 건너뛰고 다음 질문
  });
  endButton.addEventListener('click', () => stop());
  sheet.addEventListener('close', () => stop()); // 끌어내리기·바깥 누르기로 닫아도 멈춤
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

  return {start, open, stop, get active() { return active; }};
}
