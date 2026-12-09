// 하루 실시간 음성 대화 (화면 쪽): 마이크 소리를 하루 서버로 보내고, 하루가 말하는 소리를 받아 바로 틉니다.
// 받아쓰기 → 묻기 → 읽기를 차례로 하는 기존 방식(voice.js)과 달리 말이 끝나면 곧 대답하고, 하루가 말하는 중에 끼어들 수 있어요.
// 서버: core/hunbis/live.mjs (/api/hunbis/live/...). 소리는 16비트 PCM 24kHz 모노.
// 페이지 보안 정책(connect-src 'self', script-src 'self') 안에서 돌도록 웹소켓·워커 없이 fetch만 씀:
//   보내기 = 0.12초마다 모은 소리를 POST, 받기 = 한 줄에 하나씩 흘러오는 응답(NDJSON).
// (다른 파일을 불러오지 않음 → 서버 테스트가 이 파일의 계산 함수를 그대로 불러 씀)

export const LIVE_RATE = 24000;
// 실시간 대화 켜기(liveMode)·고른 목소리(liveVoice)는 계정에 저장하는 대화방 설정 값에 들어 있음 (prefs.js가 씀, 여기서는 읽기만)
export const PREFS_KEY = 'haru-hunbis-prefs-v1';
// liveMode: true = 실시간 대화 씀. 기본은 꺼짐(기존 방식) — 대화방 설정에서 켠 계정만 (시험 중)
function readPrefs(storage) {
  try {
    const value = JSON.parse(storage?.getItem(PREFS_KEY) || 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
const SEND_MS = 120;
const LEAD_S = 0.08; // 받은 소리를 이만큼 뒤에 틀기 시작 (조각 사이가 끊기지 않게)

export const liveSupported = Boolean(globalThis.navigator?.mediaDevices?.getUserMedia && (globalThis.AudioContext || globalThis.webkitAudioContext));

export function readLiveMode(storage = globalThis.localStorage) {
  return readPrefs(storage).liveMode === true;
}
// 고른 목소리 (목록에 없으면 기본)
export function readLiveVoice(info, storage = globalThis.localStorage) {
  const saved = readPrefs(storage).liveVoice;
  return info?.voices?.some(v => v.id === saved) ? saved : info?.defaultVoice || '';
}

// 서버가 실시간 대화를 할 수 있는지와 목소리 목록 (한 번 받아 둠, 실패하면 못 쓰는 것으로)
let infoPromise = null;
export function loadLiveInfo() {
  infoPromise ??= fetch('/api/hunbis/live/voices')
    .then(response => (response.ok ? response.json() : null))
    .catch(() => null)
    .then(info => (info?.available ? info : {available: false, voices: [], defaultVoice: ''}));
  return infoPromise;
}

// 마이크 소리(기기 표본율, -1~1)를 24kHz 16비트로: 구간 평균으로 낮춤 (조각 사이에 남는 부분은 다음 조각으로 넘김)
export function createDownsampler(fromRate, toRate = LIVE_RATE) {
  const ratio = fromRate / toRate;
  let position = 0;
  let sum = 0;
  let count = 0;
  return input => {
    const out = new Int16Array(Math.ceil(input.length / ratio) + 1);
    let n = 0;
    for (let i = 0; i < input.length; i++) {
      sum += input[i];
      count += 1;
      position += 1;
      if (position >= ratio) {
        position -= ratio;
        const value = Math.max(-1, Math.min(1, sum / count));
        out[n++] = value < 0 ? value * 32768 : value * 32767;
        sum = 0;
        count = 0;
      }
    }
    return out.subarray(0, n);
  };
}

// 받은 소리(base64, 16비트 PCM) → -1~1 값들
export function decodePcm(base64) {
  const binary = atob(base64);
  const out = new Float32Array(binary.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const value = binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8);
    out[i] = (value >= 32768 ? value - 65536 : value) / 32768;
  }
  return out;
}

// 소리 크기 설정용: 키운 뒤 부드럽게 누르는 곡선 (voice-volume.js와 같은 tanh)
// 아이폰은 마이크를 쓰는 동안 소리가 통화용으로 작게 남(안드로이드보다 하루 목소리가 작다는 사용자 확인, 2026-12-09) → 아이폰만 기본으로 더 키움.
// 대화방 설정의 '답 소리 크기'와 곱해지고, 너무 키우면 소리가 거칠어져 LOUD_MAX까지만.
export const IOS_LIVE_BOOST = 3.5;
export const LOUD_MAX = 8;
const isIos = /iPhone|iPad|iPod/.test(globalThis.navigator?.userAgent || '');
export const liveLoudness = (gain, ios = isIos) => Math.min(LOUD_MAX, Math.max(1, Number(gain) || 1) * (ios ? IOS_LIVE_BOOST : 1));

function loudnessCurve(gain) {
  const curve = new Float32Array(1024);
  const norm = Math.tanh(gain);
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(gain * (i / (curve.length - 1) * 2 - 1)) / norm;
  return curve;
}

// onPhase(phase, line): listening | thinking | speaking, line = 화면에 보일 글(없으면 그대로)
// onClosed(reason, {conversation, talked}): 서버가 닫았거나 끊겼을 때 (stop()으로 직접 끝낸 경우엔 안 부름)
export function createLive({onPhase = () => {}, onClosed = () => {}} = {}) {
  let run = null; // 지금 대화 한 번에 쓰는 것들
  let attempt = 0; // 시작하는 중에 끝내면(stop) 그 시작을 버리려고

  function setPhase(phase, line) {
    if (!run || run.phase === phase && line === undefined) return;
    run.phase = phase;
    onPhase(phase, line);
  }

  function flushPlayback(current = run) {
    if (!current) return;
    for (const source of current.sources) { try { source.stop(); } catch { /* 이미 끝남 */ } }
    current.sources.clear();
    current.nextAt = 0;
  }

  function play(current, base64) {
    const samples = decodePcm(base64);
    if (!samples.length) return;
    const buffer = current.ctx.createBuffer(1, samples.length, LIVE_RATE);
    buffer.getChannelData(0).set(samples);
    const source = current.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(current.output);
    const at = Math.max(current.ctx.currentTime + LEAD_S, current.nextAt);
    source.start(at);
    current.nextAt = at + buffer.duration;
    current.sources.add(source);
    source.onended = () => current.sources.delete(source);
    setPhase('speaking');
  }

  async function sendLoop(current) {
    if (current.sending || !current.pending.length || current.done) return;
    current.sending = true;
    const total = current.pending.reduce((sum, chunk) => sum + chunk.length, 0);
    const body = new Int16Array(total);
    let at = 0;
    for (const chunk of current.pending.splice(0)) { body.set(chunk, at); at += chunk.length; }
    try {
      const response = await fetch(`/api/hunbis/live/audio?s=${current.session}`, {method: 'POST', headers: {'Content-Type': 'application/octet-stream'}, body: body.buffer});
      if (!response.ok && response.status !== 413) end(current, 'gateway');
    } catch {
      current.failures += 1;
      if (current.failures >= 5) end(current, 'network'); // 잠깐 끊긴 건 넘어감
    } finally {
      current.sending = false;
    }
  }

  async function readEvents(current) {
    const response = await fetch(`/api/hunbis/live/events?s=${current.session}`, {signal: current.abort.signal});
    if (!response.ok) throw new Error('events');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, {stream: true});
      let cut;
      while ((cut = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 1);
        if (!line) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (current.done) return;
        if (event.t === 'a') play(current, event.d);
        else if (event.t === 'user') { current.talked = true; if (current.phase !== 'speaking') setPhase('thinking', event.text); }
        else if (event.t === 'reply') { current.talked = true; onPhase(current.phase, event.text); if (event.end) current.ending = true; }
        else if (event.t === 'clear') { flushPlayback(current); setPhase('listening'); }
        else if (event.t === 'ready') setPhase('listening', '');
        else if (event.t === 'closed') { end(current, event.reason); return; }
      }
    }
    end(current, 'network');
  }

  // 정리 (마이크·소리 장치를 놓음). reason이 있으면 서버·연결 쪽에서 끝난 것
  function end(current, reason) {
    if (!current || current.done) return;
    current.done = true;
    clearInterval(current.timer);
    current.abort.abort();
    try { current.node.disconnect(); current.input.disconnect(); } catch { /* 이미 끊김 */ }
    for (const track of current.stream.getTracks()) track.stop();
    flushPlayback(current);
    current.ctx.close().catch(() => {});
    // 진단: 알려 준 표본율과 실제로 1초에 받은 양이 맞는지 서버 로그로 (말 내용 없음, 숫자만)
    if (current.stats) {
      const seconds = (performance.now() - current.stats.startedAt) / 1000;
      const s = current.stats;
      const events = [`live ctx=${s.reported}`, `buf=${s.buffer || 0}`, `real=${Math.round(s.samples / seconds)}`, `sent=${Math.round(s.sent / seconds)}`, `sec=${Math.round(seconds)}`, `fresh=${s.fresh ? 1 : 0}`, `rewire=${s.rewires}`, `susp=${s.suspended}`, `hid=${s.hidden}`];
      fetch('/api/hunbis/voice-log', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({events}), keepalive: true}).catch(() => {});
    }
    if (current.session) {
      fetch('/api/hunbis/live/stop', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({session: current.session}), keepalive: true}).catch(() => {});
    }
    if (run === current) run = null;
    if (reason) onClosed(reason, {conversation: current.conversation, talked: current.talked});
  }

  // 누른 순간 안에서 불러야 아이폰이 마이크·소리를 허락함. 실패하면 던짐(code: 'mic' = 마이크 거절, 'blocked' = 누르지 않아 소리 장치가 안 켜짐, 그 밖 = 서버)
  async function start({voice = '', conversation = null, gain = 1} = {}) {
    if (run) return null;
    const mine = ++attempt;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    let ctx = new Ctx(); // 누른 순간에 소리 장치를 깨움
    const fail = (code, message) => { ctx.close().catch(() => {}); return Object.assign(new Error(message), {code}); };
    ctx.resume().catch(() => {});
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1}});
    } catch {
      throw fail('mic', '마이크를 쓸 수 없어요. 기기 설정에서 마이크 권한을 확인해 주세요.');
    }
    const stopStream = () => { for (const track of stream.getTracks()) track.stop(); };
    if (mine !== attempt) { stopStream(); ctx.close().catch(() => {}); return null; }
    // 아이폰: 마이크를 켜면 소리 장치의 표본율이 바뀌는데, 그 전에 만든 AudioContext는 옛 표본율을 그대로 알려 줘서 마이크 소리가 빠르게·느리게 틀어진 채 감
    // (하루가 한국어를 못 알아듣고 다른 나라 말로 받아씀, 2026-12-09). → 마이크를 켠 뒤 새로 만든 것을 씀. 새것이 안 켜지면 처음 것을 그대로 씀.
    const fresh = new Ctx();
    await Promise.race([fresh.resume().catch(() => {}), new Promise(resolve => setTimeout(resolve, 600))]);
    if (fresh.state === 'running') { ctx.close().catch(() => {}); ctx = fresh; } else fresh.close().catch(() => {});
    if (ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise(resolve => setTimeout(resolve, 600))]);
    if (ctx.state !== 'running') { stopStream(); throw fail('blocked', '소리 장치를 켜지 못했어요.'); }

    let started;
    try {
      const response = await fetch('/api/hunbis/live/start', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({voice, conversation})});
      started = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(started.error || '실시간 음성 대화를 시작하지 못했어요.');
    } catch (error) {
      stopStream();
      throw fail('server', error.message);
    }

    if (mine !== attempt) { // 연결하는 사이에 끝냄
      stopStream();
      ctx.close().catch(() => {});
      fetch('/api/hunbis/live/stop', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({session: started.session}), keepalive: true}).catch(() => {});
      return null;
    }

    const current = {
      ctx, stream, input: null, node: null, output: null, session: started.session, conversation: started.conversation,
      abort: new AbortController(), pending: [], sending: false, failures: 0, sources: new Set(), nextAt: 0,
      phase: '', done: false, talked: false, ending: false, timer: null, wiredAt: 0, rewires: 0, nudged: false,
    };
    run = current;
    // 표본율은 실제 받은 소리 조각에 적힌 값을 씀 (바뀌면 다시 맞춤). 진단용으로 실제 받은 양도 셈
    let rate = 0;
    let downsample = null;
    const stats = {reported: ctx.sampleRate, samples: 0, sent: 0, startedAt: performance.now(), fresh: ctx === fresh, rewires: 0, suspended: 0, hidden: 0};
    current.stats = stats;
    // 마이크 → (24kHz로 낮추기) → 보낼 줄, 답 소리 → 스피커. 소리 장치(AudioContext)를 바꿔 다시 이을 수 있게 함수로
    function wire() {
      const audio = current.ctx;
      // 소리 크기 (gain, 대화방 설정 값): 보통이면 그대로, 키울 때는 키운 뒤 부드럽게 누름
      current.output = audio.destination;
      const loud = liveLoudness(gain);
      if (loud > 1) {
        const shaper = audio.createWaveShaper();
        shaper.curve = loudnessCurve(loud);
        shaper.connect(audio.destination);
        current.output = shaper;
      }
      current.input = audio.createMediaStreamSource(stream);
      current.node = audio.createScriptProcessor(4096, 1, 1);
      const silent = audio.createGain(); // 마이크 소리가 스피커로 나가지 않게
      silent.gain.value = 0;
      current.node.onaudioprocess = event => {
        if (current.done) return;
        const data = event.inputBuffer.getChannelData(0);
        if (event.inputBuffer.sampleRate !== rate) { rate = event.inputBuffer.sampleRate; stats.buffer = rate; downsample = createDownsampler(rate); }
        stats.samples += data.length;
        const out = downsample(data);
        stats.sent += out.length;
        // 하루가 말하는 동안에는 마이크 소리 대신 무음을 보냄: 폰 스피커에서 나온 하루 목소리가 마이크로 되돌아가
        // '사용자가 한 말'로 받아써지고 하루가 스스로 말을 끊었음(아이폰, 2026-12-09). 말하는 중에 끼어들려면 동그라미를 누름.
        current.pending.push(current.phase === 'speaking' ? new Int16Array(out.length) : out);
      };
      current.input.connect(current.node);
      current.node.connect(silent);
      silent.connect(audio.destination);
      current.wiredAt = performance.now();
      current.nudged = false;
    }
    // 아이폰: 소리 장치가 켜졌다고 하고도 마이크 소리를 한 조각도 안 줄 때가 있음(2026-12-09, 3번 중 2번) → 1.2초 동안 안 오면 먼저 깨워 보고,
    // 그래도 안 오면 소리 장치를 새로 만들어 다시 이음 (세 번까지)
    function watchMic() {
      if (stats.samples || current.done || performance.now() - current.wiredAt < 1200) return;
      if (!current.nudged) { current.nudged = true; current.wiredAt = performance.now(); current.ctx.resume().catch(() => {}); return; }
      if (current.rewires >= 3) return;
      current.rewires += 1;
      stats.rewires = current.rewires;
      try { current.node.disconnect(); current.input.disconnect(); } catch { /* 이미 끊김 */ }
      flushPlayback(current);
      current.ctx.close().catch(() => {});
      current.ctx = new Ctx();
      current.ctx.resume().catch(() => {});
      wire();
    }
    wire();

    current.timer = setInterval(() => {
      sendLoop(current);
      // 다른 앱이 소리를 가져가면(알림 소리, 다른 앱의 음성 등) 안드로이드가 이 화면의 소리 장치를 멈춤 → 하루 목소리가 안 나옴. 멈춰 있으면 다시 켬.
      // 진단용으로 멈춰 있던 횟수(susp)와 화면이 가려져 있던 횟수(hid)를 셈 (0.12초에 한 번씩)
      if (current.ctx.state !== 'running') { stats.suspended += 1; current.ctx.resume().catch(() => {}); }
      if (globalThis.document?.visibilityState === 'hidden') stats.hidden += 1;
      watchMic();
      // 다 틀었으면 다시 듣는 중으로, 끝인사였으면 마침
      // 끝인사는 하루의 마지막 말이 두 번에 나뉘어 올 수 있어 조금 더 기다렸다 마침. 끝 표시가 소리보다 늦게 와서 이미 '듣는 중'이어도 마침
      if (current.ending) {
        if (current.ctx.currentTime > current.nextAt + 1.5) end(current, 'done');
      } else if (current.phase === 'speaking' && current.ctx.currentTime > current.nextAt + 0.3) setPhase('listening');
    }, SEND_MS);
    setPhase('connecting', ''); // 게이트웨이가 준비되면(ready) 듣는 중으로
    readEvents(current).catch(() => end(current, 'network'));
    return {conversation: started.conversation};
  }

  // 하루가 말하는 것을 멈춤 (끼어들기: 동그라미를 눌렀을 때)
  function interrupt() {
    if (!run) return;
    flushPlayback();
    setPhase('listening');
    fetch('/api/hunbis/live/interrupt', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({session: run.session})}).catch(() => {});
  }

  return {
    start, interrupt,
    stop() { attempt += 1; const current = run; end(current); return current ? {conversation: current.conversation, talked: current.talked} : null; },
    get active() { return Boolean(run); },
  };
}
