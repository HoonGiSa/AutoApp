import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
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

export function createSpeechRoutes({synthesizer = createSynthesizer(), speaker = null, log = console}) {
  return [{
    method: 'POST', path: '/api/hunbis/speech', access: `feature:${HUNBIS}`, core: true, ownResponse: true,
    handle: async ({body, res}) => {
      const text = plainText(typeof body?.text === 'string' ? body.text : '').slice(0, SPEECH_MAX);
      if (!text) throw new ApiError(400, '읽을 글이 없어요.');
      if (!speaker?.enabled && !synthesizer.available) throw new ApiError(503, '이 서버에서는 하루 목소리를 만들 수 없어요.');
      let sound = null;
      if (speaker?.enabled) {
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
