// 훈비스 로그인 복구: ChatGPT 사용 한도가 풀렸는데도 훈비스가 계속 "사용 한도"로 답하지 못할 때 미니서버에서 실행합니다.
//   npm run hunbis:auth            (훈비스 비서 전부)
//   npm run hunbis:auth -- <비서>  (특정 비서만, 예: hunbis-dee3642028)
// 왜: 한도에 걸리면 오픈클로가 OpenAI 쪽과 별개로 자체 대기(cooldown, 약 40분)를 걸어 두어서 한도가 풀려도 계속 막힙니다.
//     main 비서에 저장된 OpenAI 로그인(사용자가 직접 한 ChatGPT 로그인)을 훈비스 비서에 다시 연결하면 대기가 풀립니다.
// 하는 일: ① 작업 스케줄러 "OpenClaw Gateway" 멈춤 (게이트웨이가 켜져 있으면 models auth가 저장되지 않음)
//          ② 비서마다 models auth activate <main의 openai 로그인> ③ 게이트웨이 다시 켬 ④ 대기 상태 출력
// 출력에서 이메일은 가립니다. 토큰은 다루지 않습니다. 새로 로그인하는 것은 아니라서 비밀번호·인증이 필요 없습니다
// (main 로그인 자체가 끊겼다면 사용자가 직접 openclaw models auth login을 해야 합니다).

import {execFileSync} from 'node:child_process';
import {join} from 'node:path';

const OPENCLAW = process.env.OPENCLAW_ENTRY || join(process.env.APPDATA || '', 'npm', 'node_modules', 'openclaw', 'openclaw.mjs');
const TASK = 'OpenClaw Gateway';

const run = (cmd, args) => {
  try { return execFileSync(cmd, args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true}); } catch (error) { return `${error.stdout || ''}${error.stderr || ''}`; }
};
const oc = args => run(process.execPath, [OPENCLAW, ...args]);
export const maskEmail = text => text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<이메일>');
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// 'models auth list' 출력에서 첫 openai 로그인 이름 (예: openai:default)
export const openaiProfile = text => text.match(/^- (openai:\S+)/m)?.[1] || null;
// 설정의 비서 목록에서 훈비스 비서 (hunbis-<16진수 10자리>)
export const hunbisAgents = ids => ids.filter(id => /^hunbis-[0-9a-f]{10}$/.test(id));

// models auth 명령은 게이트웨이가 완전히 손을 놓은 뒤에만 됩니다("exclusive offline state ownership") → 될 때까지 다시 시도
const OFFLINE_BUSY = /exclusive offline state ownership|stop the Gateway/i;
function offline(args, {tries = 12, waitMs = 5000} = {}) {
  let out = '';
  for (let i = 0; i < tries; i += 1) {
    out = oc(args);
    if (!OFFLINE_BUSY.test(out)) return out;
    sleep(waitMs);
  }
  throw new Error('게이트웨이가 1분 넘게 멈추지 않아요. 작업 관리자에서 OpenClaw Gateway를 확인해 주세요.');
}

function main() {
  const named = process.argv.slice(2);
  const agents = named.length ? named : hunbisAgents(Object.keys(JSON.parse(oc(['config', 'get', 'agents.entries', '--json']).replace(/^[^{]*/, '')) || {}));
  if (!agents.length) throw new Error('훈비스 비서가 없어요. npm run hunbis:sync를 먼저 실행해 주세요.');

  console.log(`게이트웨이 멈춤 → ${agents.length}개 비서에 main의 OpenAI 로그인 다시 연결 → 게이트웨이 켬`);
  run('schtasks', ['/end', '/tn', TASK]);
  try {
    const profile = openaiProfile(offline(['models', 'auth', 'list', '--agent', 'main']));
    if (!profile) throw new Error('main 비서에 OpenAI 로그인이 없어요. 미니서버에서 직접 openclaw models auth login을 먼저 해 주세요.');
    for (const agent of agents) {
      const out = maskEmail(offline(['models', 'auth', 'activate', profile, '--agent', agent])).trim();
      console.log(`- ${agent}: ${out.split('\n').at(-1) || '완료'}`);
    }
  } finally {
    run('schtasks', ['/run', '/tn', TASK]);
  }
  console.log('게이트웨이를 다시 켰어요. 20초쯤 뒤 훈비스에게 말을 걸어 보세요. 대기 상태:');
  console.log(maskEmail(oc(['models', 'status'])).split('\n').filter(line => /cooldown|대기|usage|openai/i.test(line)).slice(0, 12).join('\n'));
}

if (process.argv[1]?.endsWith('hunbis-auth.mjs')) main();
