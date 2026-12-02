// 모든 JavaScript 파일의 문법을 검사합니다 (npm run check, Vercel 빌드 단계).
import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';

const ROOTS = ['server.mjs', 'core', 'modules', 'public', 'api', 'scripts', 'tests'];

function collect(path) {
  try {
    return readdirSync(path, {withFileTypes: true}).flatMap(entry => collect(join(path, entry.name)));
  } catch {
    return /\.(m?js)$/.test(path) ? [path] : [];
  }
}

const files = ROOTS.flatMap(collect);
let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], {stdio: 'inherit'});
  if (result.status !== 0) failed++;
}
console.log(`문법 검사: ${files.length}개 파일, 실패 ${failed}개`);
process.exitCode = failed ? 1 : 0;
