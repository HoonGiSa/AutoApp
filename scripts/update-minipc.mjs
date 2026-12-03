// 노트북에서 `npm run update:minipc` 한 줄로 미니PC 서버를 GitHub의 최신 코드로 바꿉니다.
// 미니PC는 GitHub에서 받으므로, 커밋·푸시하지 않은 변경은 반영되지 않는다는 점을 먼저 알려 줍니다.
// 미니PC 접속은 ~/.ssh/config의 Host minipc (Tailscale 주소, 키 로그인)를 씁니다.
import {spawnSync} from 'node:child_process';

const git = args => spawnSync('git', args, {encoding: 'utf8'}).stdout?.trim() ?? '';

git(['fetch', '--quiet']);
const unpushed = git(['rev-list', '--count', '@{u}..HEAD']);
const changed = git(['status', '--porcelain']);
if (unpushed && unpushed !== '0') console.log(`주의: 푸시하지 않은 커밋 ${unpushed}개는 미니PC에 반영되지 않습니다.`);
if (changed) console.log('주의: 커밋하지 않은 변경은 미니PC에 반영되지 않습니다.');

const result = spawnSync('ssh', ['minipc',
  'powershell -NoProfile -ExecutionPolicy Bypass -File AutoApp\\scripts\\update-server.ps1'], {stdio: 'inherit'});
process.exit(result.status ?? 1);
