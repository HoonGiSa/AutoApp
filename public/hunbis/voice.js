// 하루 탭 음성 대화: 듣기(브라우저 받아쓰기) → 하루에게 보내기 → 답 읽기(하루 목소리) → 다시 듣기.
// 받아쓰기는 브라우저 기능(SpeechRecognition), 읽기는 미니서버가 만든 하루 목소리(/api/hunbis/speech, 못 쓰면 브라우저 speechSynthesis). 외부 서비스 없음. 끝내는 말은 시리 단축어와 같은 규칙(voice-rules.js).
// 처음은 사용자가 누른 버튼 안에서 마이크·소리를 켜는 게 기본이고, 조용하면 멈추고 동그라미를 누르면 다시 들어요.
// start({auto: true}): 누르지 않고 시작해 봄(따로 설치하는 '하루 음성' 앱, /voice/). 브라우저가 막으면(아이폰) 시트만 열린 채 기다림.
import {BYE_ANSWER, isEndWord, plainText} from '/hunbis/voice-rules.js';
import {createLive, liveSupported, loadLiveInfo, readLiveMode, readLiveVoice} from '/hunbis/live.js';
import {boostWav, pcmToWav, readVolumeLevel, trimSilence, VOLUME_GAINS} from '/hunbis/voice-volume.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = Boolean(Recognition && window.speechSynthesis);

const PHASE_TEXT = {
  listening: '듣고 있어요',
  thinking: '하루가 생각하는 중이에요',
  speaking: '하루가 말하는 중이에요 · 누르면 건너뛰기',
  paused: '동그라미를 누르면 들어요',
};

// ask(text) → {ok, text, error, end}: 하루에게 보내고 답을 끝까지 받음 (hunbis.js의 sendMessage)
// wake(): 미리 깨우기 (시트를 열 때, 사용자가 말하는 동안 하루가 준비)
// 실시간 대화(live.js): 서버가 할 수 있고(loadLiveInfo) 대화방 설정에서 켠 기기면(기본 꺼짐) start()가 실시간 대화로 시작함.
//   liveConversation(): 이어 갈 대화 id(없으면 새 대화), onLiveDone({conversation, talked}): 끝난 뒤 화면이 대화 기록을 다시 받도록
const LIVE_TEXT = {
  connecting: '연결하는 중이에요',
  listening: '듣고 있어요 · 편하게 말씀하세요',
  thinking: '하루가 생각하는 중이에요',
  speaking: '하루가 말하는 중이에요 · 누르면 멈춰요',
};
const LIVE_HELP = '하루와 전화하듯 이야기해요. 말이 끝나면 바로 대답하고, 하루가 말하는 중에 동그라미를 누르면 멈춰요. 소리가 안 나면 무음 모드와 음량을 확인해 주세요.';
const LIVE_CLOSED = {
  idle: '조용해서 음성 대화를 마쳤어요.',
  limit: '음성 대화가 길어져 마쳤어요. 다시 시작할 수 있어요.',
  gateway: '음성 대화가 끊겼어요. 다시 시작해 주세요.',
  error: '음성 대화가 끊겼어요. 다시 시작해 주세요.',
  network: '연결이 끊겨 음성 대화를 마쳤어요.',
  replaced: '다른 기기에서 음성 대화를 시작했어요.',
};

export function createVoice({sheet, orb, status, said, endButton, ask, toast, wake = () => {}, liveConversation = () => null, onLiveDone = () => {}}) {
  let active = false;
  let liveOn = false; // 지금 실시간 대화 중
  let liveInfo = null;
  if (liveSupported) loadLiveInfo().then(info => { liveInfo = info; });
  const help = sheet.querySelector('p');
  const helpText = help?.textContent ?? '';
  const live = createLive({
    onPhase: (livePhase, line) => {
      if (!liveOn || !active) return;
      sheet.dataset.phase = livePhase === 'connecting' ? 'thinking' : livePhase;
      status.textContent = LIVE_TEXT[livePhase];
      if (line !== undefined) said.textContent = line;
    },
    onClosed: (reason, result) => {
      if (!liveOn) return;
      liveOn = false;
      stop(LIVE_CLOSED[reason]);
      onLiveDone(result);
    },
  });

  function startLive(options) {
    active = true;
    liveOn = true;
    if (help) help.textContent = LIVE_HELP;
    sheet.showModal();
    sheet.dataset.phase = 'thinking';
    status.textContent = LIVE_TEXT.connecting;
    said.textContent = '';
    trace('live:start');
    live.start({voice: readLiveVoice(liveInfo), conversation: liveConversation(), gain: VOLUME_GAINS[readVolumeLevel()] || 1}).catch(error => {
      trace(`live:fail:${error.code || 'server'}`);
      if (!liveOn || !active) return;
      liveOn = false;
      if (help) help.textContent = helpText;
      if (error.code === 'mic') { stop(error.message); return; }
      // 실시간 대화를 못 하면 기존 방식으로 (누른 순간이 지나 마이크가 막히면 동그라미를 누를 때까지 기다림)
      if (error.code !== 'blocked') toast(`${error.message} 기존 방식으로 들을게요.`);
      active = false;
      startTurns({...options, auto: true});
    });
  }

  let recognition = null;
  let phase = 'paused';
  let autoTry = false; // 누르지 않고 시작한 첫 듣기 (막히면 닫지 않고 기다림)

  // 진단 기록: 받아쓰기·소리 알림 순서를 서버 로그로 보냄 (/api/hunbis/voice-log, 들은 말은 글자 수만). 아이폰 마이크 문제 찾기용
  let traceBase = Date.now();
  let traceEvents = [];
  const trace = name => { traceEvents.push(`${name}+${Date.now() - traceBase}`); };
  function flushTrace() {
    if (!traceEvents.length) return;
    const events = traceEvents;
    traceEvents = [];
    fetch('/api/hunbis/voice-log', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({events}), keepalive: true}).catch(() => {});
  }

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
  async function speakInBrowser(text) {
    if (speechSynthesis.speaking || speechSynthesis.pending) {
      speechSynthesis.cancel();
      await sleep(150);
    }
    if (!active) return true;
    return new Promise(resolve => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'ko-KR';
      const voice = koreanVoice();
      if (voice) utterance.voice = voice;
      let started = false;
      utterance.onstart = () => { started = true; };
      const silentCheck = setTimeout(() => { if (!started && active) status.textContent = '소리가 나지 않아요 · 무음 모드·음량을 확인해 주세요'; }, 2500);
      // 끝 알림이 안 오는 기기가 있어서 글 길이만큼 지나면 넘어감
      const limit = setTimeout(done, 4000 + text.length * 300);
      function done(ok = true) { clearTimeout(limit); clearTimeout(silentCheck); micStale = true; resolve(ok); }
      utterance.onend = () => done();
      // 시작도 못 하고 오류면(손대지 않고 열린 앱에서 브라우저가 막음 등) false → 하루 목소리로
      utterance.onerror = event => { trace(`tts:${event.error}`); done(started); };
      usePlaybackAudio();
      speechSynthesis.speak(utterance);
      speechSynthesis.resume?.(); // 멈춘 채로 남아 있는 기기 대비
    });
  }

  // 하루 목소리: 미니서버가 만든 소리 파일(/api/hunbis/speech)을 틀어 줌. 아이폰은 받아쓰기 뒤에 브라우저 읽기가 소리를 못 내서 이쪽이 먼저.
  // 서버가 목소리를 못 만들면(503) 이번 대화 동안 브라우저 읽기로.
  const player = new Audio();
  player.preload = 'auto';
  let serverVoice = true;
  let skipPlaying = null;

  // 0.05초짜리 무음 WAV (버튼을 누른 순간 한 번 틀어서 아이폰 소리 잠금 풀기)
  const SILENT_URL = (() => {
    const samples = 1100;
    const view = new DataView(new ArrayBuffer(44 + samples * 2));
    const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 22050, true); view.setUint32(28, 44100, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, samples * 2, true);
    return URL.createObjectURL(new Blob([view], {type: 'audio/wav'}));
  })();

  // MP3 같은 소리 파일을 브라우저로 풀어 16비트 WAV로 (소리를 내지 않는 OfflineAudioContext라 누르지 않아도 됨)
  function decodeToWav(buffer) {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Offline) return Promise.reject(new Error('no decoder'));
    const context = new Offline(1, 1, 24000);
    return new Promise((resolve, reject) => {
      const done = decoded => resolve(pcmToWav(trimSilence(decoded.getChannelData(0), decoded.sampleRate), decoded.sampleRate));
      // 옛 사파리는 콜백, 요즘 브라우저는 promise — 둘 다 받음
      const pending = context.decodeAudioData(buffer.slice(0), done, reject);
      pending?.catch?.(reject);
    });
  }

  // → true: 틀었음, false: 못 틀었음(브라우저 읽기로)
  async function playFromServer(text) {
    let response;
    try {
      response = await fetch('/api/hunbis/speech', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({text})});
    } catch {
      return false;
    }
    if (response.status === 503) serverVoice = false;
    trace(`voice:${response.status}`);
    if (!response.ok) return false;
    // 대화방 설정의 '답 소리 크기'만큼 소리 파일을 키워서 틂
    const gain = VOLUME_GAINS[readVolumeLevel()];
    let type = (response.headers.get('Content-Type') || 'audio/wav').split(';')[0];
    let sound = await response.arrayBuffer();
    // 인준 목소리는 MP3로 옴 → 풀어서 WAV로 바꿔야 소리 크기를 키울 수 있음 (못 풀면 받은 그대로 틂)
    if (type !== 'audio/wav') {
      try { sound = await decodeToWav(sound); type = 'audio/wav'; } catch { trace('voice:decode-fail'); }
    }
    try { sound = boostWav(sound, gain); } catch { /* 못 키우면 받은 그대로 */ }
    const url = URL.createObjectURL(new Blob([sound], {type}));
    if (!active) { URL.revokeObjectURL(url); return true; }
    try {
      return await new Promise(resolve => {
        const limit = setTimeout(() => finish(true), 4000 + text.length * 300); // 끝 알림이 안 와도 넘어감
        function finish(played) {
          trace(`played:${played}`);
          micStale = true;
          clearTimeout(limit);
          player.onended = player.onerror = null;
          skipPlaying = null;
          resolve(played);
        }
        player.onended = () => finish(true);
        player.onerror = () => finish(false);
        skipPlaying = () => { player.pause(); finish(true); };
        usePlaybackAudio();
        player.src = url;
        player.play().then(() => trace('playing'), error => { trace(`playfail:${error.name}`); finish(false); });
      });
    } finally {
      releasePlayer();
      URL.revokeObjectURL(url);
    }
  }

  // 다 틀었으면 소리 파일을 놓아 줌: 아이폰은 audio가 파일을 쥐고 있으면 오디오를 재생 쪽으로 붙잡아 두어서
  // 다음 받아쓰기가 마이크를 못 씀 (첫 질문은 되고 두 번째부터 안 들리던 문제)
  function releasePlayer() {
    player.pause();
    player.removeAttribute('src');
    player.load();
  }

  // 아이폰 Safari 16.4+: 재생과 녹음을 함께 쓰는 오디오로 지정 (소리를 낸 뒤에도 마이크가 들리도록). 없는 브라우저는 그냥 넘어감
  // 단, 녹음 겸용 오디오는 소리가 통화 스피커(귀에 대는 쪽)로 작게 나옴. 재생 전용('playback')으로 바꾸면 크게 나오지만
  // 그 뒤 마이크가 안 켜져서(17b187e), 말할 때는 브라우저에 맡김('auto': 마이크를 안 쓰는 동안은 아래 스피커)
  function setAudioMode(type) {
    try {
      if (navigator.audioSession) navigator.audioSession.type = type;
    } catch { /* 지원 안 함 */ }
  }
  const useRecordingAudio = () => setAudioMode('play-and-record');
  const usePlaybackAudio = () => setAudioMode('auto');

  // 모든 기기가 하루 목소리(계정이 고른 인준·선히·현수, 서버가 만든 소리 파일)로 읽음. 못 받으면 폰 목소리(speechSynthesis)로.
  // 전에는 안드로이드만 폰 목소리가 먼저였음(서버 목소리가 느리던 때) — 서버 목소리가 빨라져 통일(사용자 결정 2026-12-09).
  async function speak(text) {
    await sleep(300); // 받아쓰기가 마이크를 놓을 시간
    if (!active) return;
    if (serverVoice && await playFromServer(text)) return;
    if (active) await speakInBrowser(text);
  }

  function skipSpeaking() {
    skipPlaying?.();
    try { speechSynthesis.cancel(); } catch { /* 읽는 중 아님 */ }
  }

  // 아이폰 브라우저는 말이 끝나도 받아쓰기가 저절로 끝나지 않거나 끝 알림(onend)이 안 올 때가 있어서,
  // 들은 말이 잠깐 멈추면 직접 끝내고, 끝 알림이 늦으면 기다리지 않고 넘어감
  const QUIET_MS = 1500; // 말이 이만큼 멈추면 다 말한 것으로
  const NO_SPEECH_MS = 8000; // 이만큼 아무 말이 없으면 기다림 상태로
  const END_WAIT_MS = 1000; // 끝내라고 한 뒤 끝 알림을 기다리는 시간
  let finishListening = null; // 동그라미를 눌러 지금까지 들은 말로 보내기
  // 아이폰·아이패드: 하루가 소리를 낸 뒤 '처음' 켜는 받아쓰기는 마이크가 켜졌다고 하지만(audiostart) 소리가 하나도 안 들어옴.
  // 누르든 저절로든 상관없고, 그다음 받아쓰기부터는 들림 (진단 기록으로 확인).
  // → 소리를 낸 뒤엔 버리는 받아쓰기를 한 번 켰다 끄고(예열) 진짜로 들음. 갤럭시 등은 예열 없이.
  const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let micStale = false; // 소리를 낸 뒤 아직 예열 안 함

  function warmUpMic() {
    return new Promise(resolve => {
      const rec = new Recognition();
      rec.lang = 'ko-KR';
      let timer = null;
      let over = false;
      const done = () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        try { rec.abort(); } catch { /* 이미 끝남 */ }
        trace('warm:done');
        setTimeout(resolve, 300);
      };
      rec.onaudiostart = () => { trace('warm:audio'); clearTimeout(timer); timer = setTimeout(done, 500); };
      rec.onend = done;
      timer = setTimeout(done, 2000);
      try {
        rec.start();
        trace('warm');
      } catch {
        done();
      }
    });
  }

  function listen() {
    if (!active) return;
    if (isApple && micStale) {
      micStale = false;
      setPhase('listening');
      warmUpMic().then(listen);
      return;
    }
    useRecordingAudio();
    trace(`listen:session=${navigator.audioSession?.type ?? 'none'}`);
    setPhase('listening');
    let heard = '';
    let failed = '';
    let done = false;
    let quietTimer = null;
    let micOn = false;
    const rec = new Recognition();
    recognition = rec;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(quietTimer);
      clearTimeout(noSpeechTimer);
      trace(`finish:heard=${heard.trim().length}:mic=${micOn}:err=${failed || 'none'}`);
      flushTrace();
      finishListening = null;
      try { rec.abort(); } catch { /* 이미 끝남 */ }
      if (recognition === rec) recognition = null;
      if (!active) return;
      const wasAuto = autoTry;
      autoTry = false;
      if (failed === 'not-allowed' || failed === 'service-not-allowed') {
        if (wasAuto) setPhase('paused'); // 손대지 않고는 못 켜는 기기: 동그라미를 누르면 시작
        else stop('마이크를 쓸 수 없어요. 브라우저나 기기 설정에서 마이크를 허용해 주세요.');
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
    rec.onaudiostart = () => { micOn = true; trace('audiostart'); };
    rec.onstart = () => trace('recstart');
    rec.onsoundstart = () => trace('soundstart');
    rec.onspeechstart = () => trace('speechstart');
    rec.onaudioend = () => trace('audioend');

    rec.lang = 'ko-KR';
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = event => {
      trace('result');
      heard = [...event.results].map(result => result[0].transcript).join('');
      said.textContent = heard;
      clearTimeout(quietTimer);
      if (event.results[event.results.length - 1].isFinal) endSoon();
      else quietTimer = setTimeout(endSoon, QUIET_MS);
    };
    rec.onerror = event => { failed = event.error; trace(`error:${event.error}`); };
    rec.onend = () => { trace('end'); finish(); };
    try {
      rec.start();
    } catch (error) {
      trace(`startfail:${error?.name}`);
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
    const answer = result.ok ? plainText(result.text) || (result.end ? BYE_ANSWER : '답이 비어 있어요.') : result.error;
    setPhase('speaking', answer);
    await speak(answer);
    if (!active) return;
    if (result.end) { stop(); return; } // 하루가 끝인사로 판단함
    if (!result.ok) {
      setPhase('paused', answer); // 답은 화면에 남겨 두고, 동그라미를 누르면 다음 질문
      return;
    }
    await sleep(400); // 소리를 놓은 뒤 마이크로 바뀔 시간
    if (active) listen();
  }

  // 소리 내기 잠금 풀기: 사용자가 누른 순간에 빈 말을 한 번 (아이폰은 그래야 나중에 읽어 줌)
  // 빈 말('')은 아이폰이 무시해 잠금이 안 풀릴 수 있어서, 들리지 않는 짧은 말로
  // 소리 파일은 '음소거로' 한 번 틀어 둠: 아이폰은 누른 순간 play()한 audio를 나중에도 틀게 해 주는데,
  // 소리를 내며 틀면 오디오가 재생 쪽으로 넘어가 받아쓰기가 마이크를 못 씀
  // 한 번 풀면 대화가 끝날 때까지 유지되니 처음 누를 때만 (다시 틀면 마이크와 부딪힐 수 있음)
  let unlocked = false;
  const unlockSound = () => {
    if (unlocked) return;
    unlocked = true;
    player.muted = true;
    player.src = SILENT_URL;
    player.play().then(() => releasePlayer(), () => {}).finally(() => { player.muted = false; });
    const silent = new SpeechSynthesisUtterance('네');
    silent.lang = 'ko-KR';
    silent.volume = 0;
    speechSynthesis.speak(silent);
  };

  // 버튼을 누른 순간에 불러야 아이폰이 소리·마이크를 허락함
  // greeting: 듣기 전에 먼저 읽을 인사 (말로 연 '하루 음성' 앱이 열렸는지 소리로 알 수 있게, 시리 단축어의 '텍스트 말하기' 같은 것)
  function start({auto = false, greeting = ''} = {}) {
    if (active) return;
    // 열자마자 시작할 때('하루 음성' 앱)는 실시간 대화를 쓸 수 있는지 아직 못 받았을 수 있음 → 받고 나서 시작
    // (누르지 않은 시작이라 기다려도 됨. 버튼으로 시작할 때는 누른 순간에 불러야 해서 기다리지 않음)
    trace(`mode:live=${readLiveMode() ? 1 : 0}:info=${liveInfo ? (liveInfo.available ? 1 : 0) : 'none'}:sup=${liveSupported ? 1 : 0}`);
    if (auto && !liveInfo && liveSupported && readLiveMode()) {
      loadLiveInfo().then(info => { liveInfo = info; start({auto, greeting}); });
      return;
    }
    if (liveInfo?.available && readLiveMode()) { startLive({auto, greeting}); return; }
    startTurns({auto, greeting});
  }

  // 기존 방식: 듣기(받아쓰기) → 보내기 → 읽기
  function startTurns({auto = false, greeting = ''} = {}) {
    autoTry = auto;
    traceBase = Date.now();
    trace(auto ? 'start:auto' : 'start');
    open();
    if (greeting) { greet(greeting); return; }
    listen(); // 마이크 먼저
    unlockSound();
  }

  async function greet(text) {
    trace('greet');
    setPhase('speaking', text);
    await speak(text);
    if (!active) return;
    await sleep(400); // 소리를 놓은 뒤 마이크로 바뀔 시간
    if (active) listen();
  }

  // 시트만 열고 기다림 (앱 바로가기로 열었을 때, 누르기 전엔 마이크를 켤 수 없음)
  function open() {
    if (active) return;
    active = true;
    wake();
    if (help) help.textContent = helpText;
    if (!sheet.open) sheet.showModal();
    setPhase('paused');
  }

  function stop(message) {
    if (!active) return;
    trace('stop');
    flushTrace();
    active = false;
    if (liveOn) { // 직접 끝냄 (끝내기·시트 닫기·다른 앱으로)
      liveOn = false;
      const result = live.stop();
      if (result) onLiveDone(result);
    }
    try { recognition?.abort(); } catch { /* 이미 끝남 */ }
    recognition = null;
    finishListening = null;
    skipSpeaking();
    player.pause();
    if (sheet.open) sheet.close();
    if (message) toast(message);
  }

  orb.addEventListener('click', () => {
    if (liveOn) { if (sheet.dataset.phase === 'speaking') live.interrupt(); return; }
    trace(`tap:${phase}`);
    if (phase === 'paused') { listen(); unlockSound(); }
    else if (phase === 'listening') finishListening?.(); // 지금까지 들은 말로 바로 보내기
    else if (phase === 'speaking') skipSpeaking(); // 읽기 건너뛰고 다음 질문
  });
  endButton.addEventListener('click', () => stop());
  sheet.addEventListener('close', () => stop()); // 끌어내리기·바깥 누르기로 닫아도 멈춤
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

  return {start, open, stop, get active() { return active; }};
}
