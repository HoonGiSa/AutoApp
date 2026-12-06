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
        if (code === 0 && wav.subarray(0, 4).toString('latin1') === 'RIFF') resolve(wav);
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
  }];
}
