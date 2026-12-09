import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';
import {plainText} from '../../public/hunbis/voice-rules.js';

// 하루 목소리: 답을 소리 파일로 만들어 보냄. 먼저 오픈클로 읽어 주기(마이크로소프트 한국어 음성 '인준', MP3),
// 안 되면 미니서버(윈도우)에 들어 있는 한국어 음성(Microsoft Heami, System.Speech, WAV).
// 아이폰 브라우저의 읽기 기능(speechSynthesis)이 받아쓰기 뒤에 소리를 내지 못해서, 하루 탭 음성 대화가 이 소리를 틀어 줌.
// 둘 다 못 쓰면 503 → 화면은 브라우저 읽기로 대신함.
//   POST /api/hunbis/speech {text} → audio/mpeg 또는 audio/wav
export const SPEECH_MAX = 1000; // 글자 (음성 대화 답은 두세 문장)
const SPEECH_TIMEOUT_MS = 20_000;
const VOICE_LOG_MAX = 60; // 진단 기록 한 번에 받는 알림 수

// 글은 표준 입력으로 넘김 (명령줄에 넣지 않음 → 따옴표·특수 문자로 명령이 바뀔 일이 없음)
const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$text = [Console]::In.ReadToEnd()
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice = $speaker.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'ko-KR' } | Select-Object -First 1
if (-not $voice) { [Console]::Error.Write('no-korean-voice'); exit 3 }
$speaker.SelectVoice($voice.VoiceInfo.Name)
$speaker.Rate = 1
$memory = New-Object System.IO.MemoryStream
$speaker.SetOutputToWaveStream($memory)
$speaker.Speak($text)
$speaker.SetOutputToNull()
$bytes = $memory.ToArray()
$out = [Console]::OpenStandardOutput()
$out.Write($bytes, 0, $bytes.Length)
$out.Flush()
`;
const ENCODED = Buffer.from(SCRIPT, 'utf16le').toString('base64');

// 소리 키우기: 윈도우 음성은 작게 나와서 가장 큰 소리가 최대치 가까이 되도록 키움 (16비트 PCM만, 최대 4배)
const TARGET_PEAK = 30_000;
const MAX_GAIN = 4;
export function louder(wav) {
  if (wav.length < 44 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') return wav;
  let at = 12;
  let bits = 0;
  while (at + 8 <= wav.length) {
    const id = wav.toString('latin1', at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === 'fmt ') bits = wav.readUInt16LE(body + 14);
    if (id === 'data') {
      if (bits !== 16) return wav;
      const end = Math.min(body + size, wav.length);
      let peak = 0;
      for (let i = body; i + 1 < end; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
      const gain = peak ? Math.min(MAX_GAIN, TARGET_PEAK / peak) : 1;
      if (gain <= 1.05) return wav;
      const out = Buffer.from(wav);
      for (let i = body; i + 1 < end; i += 2) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(wav.readInt16LE(i) * gain))), i);
      return out;
    }
    at = body + size + (size & 1);
  }
  return wav;
}

// 글 → WAV Buffer (실패하면 Error)
export function createSynthesizer({platform = process.platform, spawnImpl = spawn, timeoutMs = SPEECH_TIMEOUT_MS} = {}) {
  const available = platform === 'win32';
  function synthesize(text) {
    if (!available) return Promise.reject(new Error('unavailable'));
    return new Promise((resolve, reject) => {
      const child = spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ENCODED], {windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']});
      const chunks = [];
      let errorText = '';
      const timer = setTimeout(() => child.kill(), timeoutMs);
      child.stdout.on('data', chunk => chunks.push(chunk));
      child.stderr.on('data', chunk => { errorText += chunk; });
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', code => {
        clearTimeout(timer);
        const wav = Buffer.concat(chunks);
        if (code === 0 && wav.subarray(0, 4).toString('latin1') === 'RIFF') resolve(louder(wav));
        else reject(new Error(errorText.includes('no-korean-voice') ? 'no-korean-voice' : `speech failed (${code})`));
      });
      child.stdin.end(text, 'utf8');
    });
  }
  return {available, synthesize};
}

// 오픈클로 읽어 주기 (게이트웨이 tts.speak): 하루 동기화가 맞춰 둔 목소리(hunbis-sync.mjs VOICE, 마이크로소프트 한국어 음성 '인준')로 소리(MP3)를 받음.
// 윈도우 음성(Heami)보다 자연스러워 먼저 쓰고, 실패하면 윈도우 음성으로 대신함. 읽을 글이 마이크로소프트 서버로 감(윈도우 음성은 미니서버 안에서만).
// 글은 명령 인자로 넘기지만 셸을 거치지 않음(node로 바로 실행 → 따옴표·특수 문자로 명령이 바뀔 일이 없음). 명령 한 번에 2.5초쯤.
// 끄려면 HARU_OPENCLAW_VOICE=0. 오픈클로가 없는 컴퓨터에서는 아무것도 안 함.
const OPENCLAW_TIMEOUT_MS = 12_000;
const AUDIO_TYPES = ['audio/mpeg', 'audio/wav'];
const openclawEntry = env => env.OPENCLAW_ENTRY || join(env.APPDATA || '', 'npm', 'node_modules', 'openclaw', 'openclaw.mjs');

export function createOpenclawSpeaker({env = process.env, spawnImpl = spawn, timeoutMs = OPENCLAW_TIMEOUT_MS, available} = {}) {
  const entry = openclawEntry(env);
  const enabled = available ?? (env.HARU_OPENCLAW_VOICE !== '0' && existsSync(entry));
  // 글 → {audio: Buffer, type} (실패하면 Error, 글 내용은 오류에 담지 않음)
  function speak(text) {
    if (!enabled) return Promise.reject(new Error('unavailable'));
    return new Promise((resolve, reject) => {
      const args = [entry, 'gateway', 'call', 'tts.speak', '--params', JSON.stringify({text}), '--timeout', String(timeoutMs), '--json'];
      const child = spawnImpl(process.execPath, args, {env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
      let out = '';
      const timer = setTimeout(() => child.kill(), timeoutMs + 5000);
      child.stdout.on('data', chunk => { out += chunk; });
      child.stderr.on('data', () => {});
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', code => {
        clearTimeout(timer);
        try {
          const result = JSON.parse(out);
          const audio = Buffer.from(typeof result.audioBase64 === 'string' ? result.audioBase64 : '', 'base64');
          if (code === 0 && audio.length > 100 && AUDIO_TYPES.includes(result.mimeType)) return resolve({audio, type: result.mimeType});
        } catch { /* 아래에서 실패 처리 */ }
        reject(new Error(`openclaw speech failed (${code})`));
      });
    });
  }
  return {enabled, speak};
}

// 계정마다 고르는 하루 목소리 (2026-12-09): 마이크로소프트 한국어 음성 셋 중 하나. 대화방 설정에서 고르고 계정에 저장(user_settings, 이 이름으로).
// 그 계정으로 로그인한 기기는 모두 같은 목소리로 읽음(안드로이드만 '폰 목소리'를 기기에서 따로 고를 수 있음, voice.js).
export const SPEECH_VOICES = [
  {id: 'injoon', name: '인준', detail: '남성', voice: 'ko-KR-InJoonNeural'},
  {id: 'sunhi', name: '선히', detail: '여성', voice: 'ko-KR-SunHiNeural'},
  {id: 'hyunsu', name: '현수', detail: '남성', voice: 'ko-KR-HyunsuMultilingualNeural'},
];
export const DEFAULT_SPEECH_VOICE = 'injoon';
export const SPEECH_VOICE_KEY = 'haru-speech-voice-v1';
export const SPEECH_SAMPLE = '안녕하세요, 하루예요. 이 목소리로 답을 읽어 드릴게요.';
const voiceOf = id => SPEECH_VOICES.find(v => v.id === id) || null;

// 마이크로소프트 읽어 주기를 직접 부름: 오픈클로에 들어 있는 부품(node-edge-tts, MIT)을 오픈클로 설치 폴더에서 불러 씀 → 요청마다 목소리를 정할 수 있고
// 명령을 따로 띄우지 않아 빠름(0.6초쯤, 게이트웨이 tts.speak는 2.5초쯤). 게이트웨이 tts.speak는 글만 받고 목소리·비서를 지정할 수 없고,
// 비서별 tts 설정(agents.entries.*.tts)도 tts.convert에 적용되지 않았음(2026-12-09 확인). 공식 문서가 없는 무료 서비스라 짧은 시간에 많이 부르면 429로 거절함
// (그땐 아래 순서대로 대신함). 읽을 글이 마이크로소프트 서버로 감. 끄려면 HARU_EDGE_VOICE=0. 오픈클로가 없는 컴퓨터에서는 아무것도 안 함.
const EDGE_TIMEOUT_MS = 8000;
const EDGE_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';
const EDGE_RETRY_MS = 700;
export function createEdgeSpeaker({env = process.env, load, timeoutMs = EDGE_TIMEOUT_MS, retryMs = EDGE_RETRY_MS, available} = {}) {
  const home = join(env.APPDATA || '', 'npm', 'node_modules', 'openclaw');
  const enabled = available ?? (env.HARU_EDGE_VOICE !== '0' && (Boolean(load) || existsSync(join(home, 'node_modules', 'node-edge-tts'))));
  let EdgeTTS = null;
  // 글·목소리 이름 → {audio: Buffer, type} (실패하면 Error, 글 내용은 오류에 담지 않음)
  async function speak(text, voice) {
    if (!enabled) throw new Error('unavailable');
    EdgeTTS ??= load ? await load() : createRequire(join(home, 'package.json'))('node-edge-tts').EdgeTTS;
    // 거절(429)은 잠깐 뒤 다시 하면 대개 됨 → 한 번만 다시 (다른 방법으로 넘어가면 대화 중에 목소리가 바뀌므로)
    let failure = 'empty';
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, retryMs));
      const tts = new EdgeTTS({voice, lang: 'ko-KR', outputFormat: EDGE_FORMAT, timeout: timeoutMs});
      const chunks = [];
      try {
        for await (const chunk of tts.streamAudio(text)) if (Buffer.isBuffer(chunk)) chunks.push(chunk);
      } catch (error) {
        failure = String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 60);
        continue;
      }
      const audio = Buffer.concat(chunks);
      if (audio.length >= 100) return {audio, type: 'audio/mpeg'};
      failure = 'empty';
    }
    throw new Error(`edge speech failed (${failure})`);
  }
  return {enabled, speak};
}

// settings: 계정별 설정 저장소(core/settings-store.mjs) — 없으면 목소리 고르기 없이 기본 목소리
export function createSpeechRoutes({synthesizer = createSynthesizer(), speaker = null, edge = null, settings = null, log = console}) {
  const samples = new Map(); // 목소리 id → 들어 보기 소리
  const savedVoice = userId => {
    try { return voiceOf(JSON.parse(settings?.list(userId)?.[SPEECH_VOICE_KEY] ?? 'null')?.voice)?.id || DEFAULT_SPEECH_VOICE; } catch { return DEFAULT_SPEECH_VOICE; }
  };
  return [{
    method: 'POST', path: '/api/hunbis/speech', access: `feature:${HUNBIS}`, core: true, ownResponse: true,
    handle: async ({body, res, account}) => {
      const text = plainText(typeof body?.text === 'string' ? body.text : '').slice(0, SPEECH_MAX);
      if (!text) throw new ApiError(400, '읽을 글이 없어요.');
      if (!edge?.enabled && !speaker?.enabled && !synthesizer.available) throw new ApiError(503, '이 서버에서는 하루 목소리를 만들 수 없어요.');
      let sound = null;
      // 목소리: 요청에 적힌 것(대화방 설정의 들어 보기) → 그 계정이 고른 것 → 기본
      if (edge?.enabled) {
        const voice = voiceOf(body?.voice) || voiceOf(account ? savedVoice(account.id) : DEFAULT_SPEECH_VOICE);
        try {
          sound = await edge.speak(text, voice.voice);
        } catch (error) {
          log.error(`하루 목소리(직접) 실패, 다른 방법으로 대신함: ${error.message}`);
        }
      }
      if (!sound && speaker?.enabled) {
        try {
          sound = await speaker.speak(text);
        } catch (error) {
          log.error(`오픈클로 목소리 실패${synthesizer.available ? ', 윈도우 음성으로 대신함' : ''}: ${error.message}`);
        }
      }
      if (!sound && synthesizer.available) {
        try {
          sound = {audio: await synthesizer.synthesize(text), type: 'audio/wav'};
        } catch (error) {
          log.error(`하루 목소리 만들기 실패: ${error.message}`);
        }
      }
      if (!sound) throw new ApiError(503, '하루 목소리를 만들지 못했어요.');
      res.writeHead(200, {'Content-Type': sound.type, 'Content-Length': sound.audio.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
      res.end(sound.audio);
    },
  }, {
    // 고를 수 있는 목소리와 이 계정이 고른 것. choose: 고를 수 있는지(직접 읽어 주기가 되고 로그인한 계정일 때만)
    method: 'GET', path: '/api/hunbis/speech/voices', access: `feature:${HUNBIS}`, core: true,
    handle: async ({account}) => ({
      choose: Boolean(edge?.enabled && settings && account),
      voices: SPEECH_VOICES.map(({id, name, detail}) => ({id, name, detail})),
      selected: account ? savedVoice(account.id) : DEFAULT_SPEECH_VOICE,
    }),
  }, {
    // 들어 보기: 목소리마다 같은 안내 말 한 번만 만들어 서버가 켜져 있는 동안 기억(자주 부르면 마이크로소프트가 거절하므로)
    method: 'GET', path: '/api/hunbis/speech/sample', access: `feature:${HUNBIS}`, core: true, ownResponse: true,
    handle: async ({url, res}) => {
      const voice = voiceOf(url.searchParams.get('voice'));
      if (!voice) throw new ApiError(400, '고를 수 없는 목소리예요.');
      if (!edge?.enabled) throw new ApiError(503, '지금은 들어 볼 수 없어요.');
      let sound = samples.get(voice.id);
      if (!sound) {
        try {
          sound = await edge.speak(SPEECH_SAMPLE, voice.voice);
        } catch (error) {
          log.error(`목소리 들어 보기 실패: ${error.message}`);
          throw new ApiError(503, '지금은 들어 볼 수 없어요.');
        }
        samples.set(voice.id, sound);
      }
      res.writeHead(200, {'Content-Type': sound.type, 'Content-Length': sound.audio.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff'});
      res.end(sound.audio);
    },
  }, {
    // 이 계정의 목소리 정하기 (그 계정의 모든 기기에 적용)
    method: 'POST', path: '/api/hunbis/speech/voice', access: `feature:${HUNBIS}`, core: true,
    handle: async ({body, account}) => {
      const voice = voiceOf(body?.voice);
      if (!voice) throw new ApiError(400, '고를 수 없는 목소리예요.');
      if (!settings || !account) throw new ApiError(503, '로그인한 계정에서만 목소리를 정할 수 있어요.');
      settings.set(account.id, SPEECH_VOICE_KEY, JSON.stringify({voice: voice.id}));
      return {selected: voice.id};
    },
  }, {
    // 음성 대화 진단 기록: 휴대폰에서 받아쓰기·소리 알림이 어떤 순서로 왔는지 서버 로그(logs/server.log)에 한 줄로 남김.
    // 휴대폰 화면만으로는 마이크가 왜 안 켜지는지 알 수 없어서. 들은 말 내용은 보내지 않음(글자 수만), 짧은 이름만 받음.
    method: 'POST', path: '/api/hunbis/voice-log', access: `feature:${HUNBIS}`, core: true,
    handle: async ({body}) => {
      const events = Array.isArray(body?.events) ? body.events : [];
      const line = events.slice(0, VOICE_LOG_MAX).map(e => String(e).replace(/[^\w:.=\-+ ]/g, '').slice(0, 40)).join(' ');
      if (line) (log.info ?? log.log).call(log, `음성 대화 진단: ${line}`);
      return {ok: true};
    },
  }];
}
