import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const ROOT = new URL('../', import.meta.url);

test('mini PC update command is wired and its script stays readable by Windows PowerShell', async () => {
  const pkg = JSON.parse(await readFile(new URL('package.json', ROOT), 'utf8'));
  assert.equal(pkg.scripts['update:minipc'], 'node scripts/update-minipc.mjs');
  const runner = await readFile(new URL('scripts/update-minipc.mjs', ROOT), 'utf8');
  assert.match(runner, /scripts\\\\update-server\.ps1/);

  const bytes = await readFile(new URL('scripts/update-server.ps1', ROOT));
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM이 없으면 PowerShell 5.1이 한글을 깨뜨림');
  const script = bytes.toString('utf8');
  assert.ok(script.indexOf('npm test') < script.indexOf('Start-ScheduledTask'), '테스트가 재시작보다 먼저');
  assert.match(script, /Stop-Update '테스트 실패/);
});
