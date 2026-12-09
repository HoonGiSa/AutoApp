import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createEdgeSpeaker, createOpenclawSpeaker, createSpeechRoutes, createSynthesizer, DEFAULT_SPEECH_VOICE, louder, SPEECH_MAX, SPEECH_VOICES} from '../core/hunbis/speech.mjs';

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

function pcmWav(samples) {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write('RIFF', 0, 'latin1'); wav.writeUInt32LE(36 + samples.length * 2, 4); wav.write('WAVEfmt ', 8, 'latin1');
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(22050, 24);
  wav.writeUInt32LE(44100, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'latin1'); wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => wav.writeInt16LE(s, 44 + i * 2));
  return wav;
}

test('quiet Windows voice is made louder, up to 4x, without clipping', () => {
  const quiet = louder(pcmWav([1000, -2000, 500]));
  assert.deepEqual([0, 1, 2].map(i => quiet.readInt16LE(44 + i * 2)), [4000, -8000, 2000], '최대 4배');
  const mid = louder(pcmWav([10000, -15000]));
  assert.equal(mid.readInt16LE(46), -30000, '가장 큰 소리가 30000 가까이');
  const loud = pcmWav([32000]);
  assert.equal(louder(loud), loud, '이미 크면 그대로');
  assert.equal(louder(Buffer.from('oops')).toString(), 'oops');
});

test('voice chat diagnostics land in the server log as one short line', async () => {
  const lines = [];
  const route = createSpeechRoutes({synthesizer: {available: true}, log: {info: line => lines.push(line), error() {}}}).find(r => r.path === '/api/hunbis/voice-log');
  assert.equal(route.path, '/api/hunbis/voice-log');
  assert.equal(route.access, 'feature:hunbis');
  assert.deepEqual(await route.handle({body: {events: ['start+0', 'listen:session=play-and-record+3', '<script>+9', 'x'.repeat(99)]}}), {ok: true});
  assert.equal(lines[0], `음성 대화 진단: start+0 listen:session=play-and-record+3 script+9 ${'x'.repeat(40)}`, '이상한 글자는 빼고 길이는 자름');
  await route.handle({body: {events: 'nope'}});
  assert.equal(lines.length, 1, '비었으면 안 남김');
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

// 오픈클로 읽어 주기(인준 목소리)를 먼저 쓰고, 안 되면 윈도우 음성으로
function fakeCli({stdout = '', code = 0} = {}) {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    calls.push({command, args, options});
    setImmediate(() => { child.stdout.end(stdout); child.stderr.end(''); setImmediate(() => child.emit('close', code)); });
    return child;
  };
  return {spawnImpl, calls};
}

test('the OpenClaw voice is asked without a shell and gives back its sound', async () => {
  const mp3 = Buffer.alloc(300, 7);
  const cli = fakeCli({stdout: JSON.stringify({audioBase64: mp3.toString('base64'), mimeType: 'audio/mpeg', provider: 'microsoft'})});
  const speaker = createOpenclawSpeaker({env: {OPENCLAW_ENTRY: 'C:/oc/openclaw.mjs'}, spawnImpl: cli.spawnImpl, available: true});
  const sound = await speaker.speak('오늘 "맑음" & 3도; rm -rf');
  assert.equal(sound.type, 'audio/mpeg');
  assert.ok(sound.audio.equals(mp3));
  const [call] = cli.calls;
  assert.equal(call.command, process.execPath, 'node로 바로 실행(셸 없음)');
  assert.ok(!call.options.shell);
  assert.deepEqual(call.args.slice(0, 5), ['C:/oc/openclaw.mjs', 'gateway', 'call', 'tts.speak', '--params']);
  assert.deepEqual(JSON.parse(call.args[5]), {text: '오늘 "맑음" & 3도; rm -rf'}, '글은 인자 하나로 그대로');
  const bad = [fakeCli({stdout: 'not json'}), fakeCli({stdout: JSON.stringify({audioBase64: mp3.toString('base64'), mimeType: 'text/html'})}), fakeCli({stdout: '{}', code: 1})];
  for (const each of bad) {
    await assert.rejects(createOpenclawSpeaker({spawnImpl: each.spawnImpl, available: true}).speak('비밀 글'), error => !error.message.includes('비밀 글'));
  }
  const offByEnv = createOpenclawSpeaker({env: {HARU_OPENCLAW_VOICE: '0', OPENCLAW_ENTRY: process.execPath}});
  assert.equal(offByEnv.enabled, false, 'HARU_OPENCLAW_VOICE=0 으로 끔');
  assert.equal(createOpenclawSpeaker({env: {OPENCLAW_ENTRY: 'C:/없는/openclaw.mjs'}}).enabled, false, '오픈클로가 없으면 안 씀');
});

test('the speech route prefers the OpenClaw voice and falls back to the Windows voice', async () => {
  const windows = {available: true, synthesize: async () => Buffer.from('RIFFwav')};
  const quiet = {error() {}};
  const good = {enabled: true, speak: async () => ({audio: Buffer.from('mp3!'), type: 'audio/mpeg'})};
  const res = fakeRes();
  await createSpeechRoutes({synthesizer: windows, speaker: good, log: quiet})[0].handle({body: {text: '안녕'}, res});
  assert.equal(res.headers['Content-Type'], 'audio/mpeg');
  assert.equal(String(res.body), 'mp3!');
  const errors = [];
  const broken = {enabled: true, speak: async () => { throw new Error('openclaw speech failed (1)'); }};
  const res2 = fakeRes();
  await createSpeechRoutes({synthesizer: windows, speaker: broken, log: {error: m => errors.push(m)}})[0].handle({body: {text: '안녕'}, res: res2});
  assert.equal(res2.headers['Content-Type'], 'audio/wav', '실패하면 윈도우 음성');
  assert.equal(errors.length, 1);
  const res3 = fakeRes();
  await createSpeechRoutes({synthesizer: {available: false}, speaker: good, log: quiet})[0].handle({body: {text: '안녕'}, res: res3});
  assert.equal(res3.status, 200, '윈도우 음성이 없어도 오픈클로 목소리로');
  await assert.rejects(createSpeechRoutes({synthesizer: {available: false}, speaker: broken, log: quiet})[0].handle({body: {text: '안녕'}, res: fakeRes()}), error => error.status === 503);
});

// 계정별 목소리: 직접 읽어 주기(마이크로소프트)를 목소리 이름과 함께 부름
function fakeEdge({fail = false, failFirst = 0} = {}) {
  const made = [];
  class EdgeTTS {
    constructor(options) { this.options = options; }
    async* streamAudio(text) {
      made.push({text, ...this.options});
      if (fail || made.length <= failFirst) throw new Error('429 Too Many Requests');
      yield Buffer.from('ID3' + 'x'.repeat(120));
      yield {part: text, start: 0, end: 1}; // 자막 줄은 소리가 아님
      yield Buffer.from('y'.repeat(40));
    }
  }
  return {load: async () => EdgeTTS, made};
}
function fakeSettings() {
  const rows = new Map();
  return {
    list: userId => Object.fromEntries([...rows].filter(([k]) => k.startsWith(`${userId} `)).map(([k, v]) => [k.slice(userId.length + 1), v])),
    set: (userId, key, value) => rows.set(`${userId} ${key}`, value),
  };
}
const routeOf = (routes, method, path) => routes.find(r => r.method === method && r.path === path);

test('the direct voice asks Microsoft with the chosen voice and joins the sound pieces', async () => {
  const {load, made} = fakeEdge();
  const edge = createEdgeSpeaker({load});
  assert.equal(edge.enabled, true);
  const sound = await edge.speak('안녕하세요', 'ko-KR-SunHiNeural');
  assert.equal(sound.type, 'audio/mpeg');
  assert.equal(sound.audio.length, 163, '소리 조각만 이어 붙임');
  assert.equal(made[0].voice, 'ko-KR-SunHiNeural');
  assert.equal(made[0].lang, 'ko-KR');
  const once = fakeEdge({failFirst: 1});
  assert.equal((await createEdgeSpeaker({load: once.load, retryMs: 0}).speak('안녕', 'v')).type, 'audio/mpeg', '거절은 한 번 다시 해 봄');
  assert.equal(once.made.length, 2);
  const broken = createEdgeSpeaker({load: fakeEdge({fail: true}).load, retryMs: 0});
  await assert.rejects(broken.speak('비밀 이야기', 'ko-KR-InJoonNeural'), error => !error.message.includes('비밀'));
  assert.equal(createEdgeSpeaker({env: {HARU_EDGE_VOICE: '0'}, load}).enabled, false, '끌 수 있음');
  assert.equal(createEdgeSpeaker({env: {APPDATA: 'Z:/none'}}).enabled, false, '오픈클로가 없으면 안 씀');
  await assert.rejects(createEdgeSpeaker({available: false}).speak('x', 'v'));
});

test('each account picks its own voice; the choice is used on every device of that account', async () => {
  const {load, made} = fakeEdge();
  const settings = fakeSettings();
  const routes = createSpeechRoutes({synthesizer: {available: false}, edge: createEdgeSpeaker({load}), settings, log: {error() {}}});
  const speech = routeOf(routes, 'POST', '/api/hunbis/speech');
  const voices = routeOf(routes, 'GET', '/api/hunbis/speech/voices');
  const choose = routeOf(routes, 'POST', '/api/hunbis/speech/voice');
  for (const route of [voices, choose]) assert.equal(route.access, 'feature:hunbis');
  const mom = {id: 'mom'};
  const dad = {id: 'dad'};
  const info = await voices.handle({account: mom});
  assert.equal(info.choose, true);
  assert.deepEqual(info.voices.map(v => v.id), SPEECH_VOICES.map(v => v.id));
  assert.equal(info.voices[0].voice, undefined, '마이크로소프트 쪽 이름은 화면에 안 보냄');
  assert.equal(info.selected, DEFAULT_SPEECH_VOICE);
  assert.deepEqual(await choose.handle({body: {voice: 'sunhi'}, account: mom}), {selected: 'sunhi'});
  await assert.rejects(choose.handle({body: {voice: 'ko-KR-SunHiNeural'}, account: mom}), error => error.status === 400);
  assert.equal((await voices.handle({account: mom})).selected, 'sunhi');
  assert.equal((await voices.handle({account: dad})).selected, DEFAULT_SPEECH_VOICE, '다른 계정은 그대로');
  const res = fakeRes();
  await speech.handle({body: {text: '안녕'}, res, account: mom});
  assert.equal(res.headers['Content-Type'], 'audio/mpeg');
  assert.equal(made.at(-1).voice, 'ko-KR-SunHiNeural');
  await speech.handle({body: {text: '안녕'}, res: fakeRes(), account: dad});
  assert.equal(made.at(-1).voice, 'ko-KR-InJoonNeural');
  await speech.handle({body: {text: '안녕', voice: 'hyunsu'}, res: fakeRes(), account: mom});
  assert.equal(made.at(-1).voice, 'ko-KR-HyunsuMultilingualNeural', '요청에 적힌 목소리가 먼저');
  await speech.handle({body: {text: '안녕', voice: '../x'}, res: fakeRes(), account: mom});
  assert.equal(made.at(-1).voice, 'ko-KR-SunHiNeural', '모르는 목소리는 고른 것으로');
  await speech.handle({body: {text: '안녕'}, res: fakeRes(), account: null});
  assert.equal(made.at(-1).voice, 'ko-KR-InJoonNeural', '로그인이 꺼져 있으면 기본');
  assert.equal((await voices.handle({account: null})).choose, false);
});

test('the sample is made once per voice and then remembered', async () => {
  const {load, made} = fakeEdge();
  const routes = createSpeechRoutes({synthesizer: {available: false}, edge: createEdgeSpeaker({load}), settings: fakeSettings(), log: {error() {}}});
  const sample = routeOf(routes, 'GET', '/api/hunbis/speech/sample');
  const ask = voice => sample.handle({url: new URL(`http://x/api/hunbis/speech/sample?voice=${voice}`), res: fakeRes()});
  await ask('sunhi');
  await ask('sunhi');
  await ask('hyunsu');
  assert.deepEqual(made.map(m => m.voice), ['ko-KR-SunHiNeural', 'ko-KR-HyunsuMultilingualNeural']);
  await assert.rejects(ask('nobody'), error => error.status === 400);
  const off = routeOf(createSpeechRoutes({synthesizer: {available: false}, log: {error() {}}}), 'GET', '/api/hunbis/speech/sample');
  await assert.rejects(off.handle({url: new URL('http://x/?voice=sunhi'), res: fakeRes()}), error => error.status === 503);
});

test('when the direct voice fails the older ways still answer', async () => {
  const errors = [];
  const routes = createSpeechRoutes({
    synthesizer: {available: true, synthesize: async () => Buffer.from('RIFFwav')},
    edge: createEdgeSpeaker({load: fakeEdge({fail: true}).load, retryMs: 0}), settings: fakeSettings(), log: {error: line => errors.push(line)},
  });
  const res = fakeRes();
  await routeOf(routes, 'POST', '/api/hunbis/speech').handle({body: {text: '비밀 이야기'}, res, account: {id: 'mom'}});
  assert.equal(res.headers['Content-Type'], 'audio/wav');
  assert.equal(errors.length, 1);
  assert.ok(!errors[0].includes('비밀'), '읽을 글은 로그에 안 남김');
});
