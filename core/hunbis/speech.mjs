import {spawn} from 'node:child_process';
import {HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';
import {plainText} from '../../public/hunbis/voice-rules.js';

// 하루 목소리: 미니서버(윈도우)에 들어 있는 한국어 음성(Microsoft Heami, System.Speech)으로 답을 소리 파일(WAV)로 만들어 보냄.
// 아이폰 브라우저의 읽기 기능(speechSynthesis)이 받아쓰기 뒤에 소리를 내지 못해서, 하루 탭 음성 대화가 이 소리를 틀어 줌.
// 외부 서비스·패키지 없음. 윈도우가 아니거나 한국어 음성이 없으면 503 → 화면은 브라우저 읽기로 대신함.
//   POST /api/hunbis/speech {text} → audio/wav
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

export function createSpeechRoutes({synthesizer = createSynthesizer(), log = console}) {
  return [{
    method: 'POST', path: '/api/hunbis/speech', access: `feature:${HUNBIS}`, core: true, ownResponse: true,
    handle: async ({body, res}) => {
      const text = plainText(typeof body?.text === 'string' ? body.text : '').slice(0, SPEECH_MAX);
      if (!text) throw new ApiError(400, '읽을 글이 없어요.');
      if (!synthesizer.available) throw new ApiError(503, '이 서버에서는 하루 목소리를 만들 수 없어요.');
      let wav;
      try {
        wav = await synthesizer.synthesize(text);
      } catch (error) {
        log.error(`하루 목소리 만들기 실패: ${error.message}`);
        throw new ApiError(503, '하루 목소리를 만들지 못했어요.');
      }
      res.writeHead(200, {'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'});
      res.end(wav);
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
