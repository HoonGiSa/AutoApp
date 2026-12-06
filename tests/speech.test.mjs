import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createSpeechRoutes, createSynthesizer, SPEECH_MAX} from '../core/hunbis/speech.mjs';

// 하루 목소리: 윈도우 음성으로 만든 WAV를 보냄. 실제 PowerShell 대신 가짜 프로세스로 검사합니다.

function fakeSpawn({stdout = Buffer.from('RIFF....WAVE'), stderr = '', code = 0} = {}) {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    let input = '';
    child.stdin.on('data', chunk => { input += chunk; });
    child.stdin.on('finish', () => {
      calls.push({command, args, options, input});
      child.stdout.end(stdout);
      child.stderr.end(stderr);
      setImmediate(() => child.emit('close', code));
    });
    return child;
  };
  return {spawnImpl, calls};
}

function fakeRes() {
  return {status: 0, headers: null, body: null, writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; }};
}

test('text goes to PowerShell through stdin, never on the command line', async () => {
  const {spawnImpl, calls} = fakeSpawn();
  const synth = createSynthesizer({platform: 'win32', spawnImpl});
  const wav = await synth.synthesize('비가 와요"; Remove-Item C:\\ -Recurse #');
  assert.equal(wav.subarray(0, 4).toString(), 'RIFF');
  assert.equal(calls[0].command, 'powershell.exe');
  assert.ok(calls[0].args.includes('-EncodedCommand'));
  assert.ok(!calls[0].args.join(' ').includes('비가'), '명령줄엔 글이 없음');
  assert.equal(calls[0].input, '비가 와요"; Remove-Item C:\\ -Recurse #');
  assert.equal(calls[0].options.windowsHide, true);
});

test('not a WAV, a missing Korean voice, or another OS is a failure', async () => {
  await assert.rejects(createSynthesizer({platform: 'win32', spawnImpl: fakeSpawn({stdout: Buffer.from('oops')}).spawnImpl}).synthesize('x'));
  await assert.rejects(createSynthesizer({platform: 'win32', spawnImpl: fakeSpawn({stdout: Buffer.alloc(0), stderr: 'no-korean-voice', code: 3}).spawnImpl}).synthesize('x'), /no-korean-voice/);
  const linux = createSynthesizer({platform: 'linux'});
  assert.equal(linux.available, false);
  await assert.rejects(linux.synthesize('x'));
});

test('the speech route reads plain text and answers audio, or a clear error', async () => {
  const spoken = [];
  const synthesizer = {available: true, synthesize: async text => { spoken.push(text); return Buffer.from('RIFFwav'); }};
  const [route] = createSpeechRoutes({synthesizer, log: {error() {}}});
  assert.equal(route.path, '/api/hunbis/speech');
  assert.equal(route.access, 'feature:hunbis', '하루 권한이 있어야 함');
  const res = fakeRes();
  await route.handle({body: {text: '**맑음**이에요. ([기상청](https://k.example))'}, res});
  assert.equal(res.status, 200);
  assert.equal(res.headers['Content-Type'], 'audio/wav');
  assert.equal(spoken[0], '맑음이에요.', '마크다운·출처는 빼고 읽음');
  await route.handle({body: {text: 'a'.repeat(SPEECH_MAX + 50)}, res: fakeRes()});
  assert.equal(spoken[1].length, SPEECH_MAX);
  await assert.rejects(route.handle({body: {text: '  '}, res: fakeRes()}), /읽을 글이 없어요/);
  const [off] = createSpeechRoutes({synthesizer: {available: false}, log: {error() {}}});
  await assert.rejects(off.handle({body: {text: '안녕'}, res: fakeRes()}), error => error.status === 503);
  const [broken] = createSpeechRoutes({synthesizer: {available: true, synthesize: async () => { throw new Error('x'); }}, log: {error() {}}});
  await assert.rejects(broken.handle({body: {text: '안녕'}, res: fakeRes()}), error => error.status === 503);
});
