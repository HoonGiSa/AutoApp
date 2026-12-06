import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ARCHIVE_RETENTION, parseConfigValue, purgeNewTrash, trashEntries} from '../scripts/hunbis-sync.mjs';

// 지운 계정의 비서를 오픈클로가 휴지통으로 옮기면, 훈비스 동기화가 그때 새로 생긴 항목만 완전히 지웁니다.

test('only trash entries that appeared after the snapshot are purged, after the trash settles', () => {
  const dir = mkdtempSync(join(tmpdir(), 'haru-trash-'));
  try {
    const old = '.fs-safe-trash-1796373855035-RqfbfX';
    mkdirSync(join(dir, old));
    writeFileSync(join(dir, 'not-openclaw.txt'), 'x');
    const before = trashEntries(dir);
    assert.deepEqual([...before], [old], '오픈클로 휴지통 이름만');

    // 오픈클로가 지우는 중: 첫 항목은 바로, 나머지는 조금 늦게 생김
    mkdirSync(join(dir, '.fs-safe-trash-1796471262679-JhnoeN', 'sessions'), {recursive: true});
    let ticks = 0;
    const wait = () => {
      ticks += 1;
      if (ticks === 2) mkdirSync(join(dir, '.fs-safe-trash-1796471263113-jBttxq', 'workspace-hunbis-0000000000'), {recursive: true});
    };
    const purged = purgeNewTrash(before, {dir, quietMs: 3, stepMs: 1, maxMs: 50, wait});

    assert.equal(purged, 2, '늦게 생긴 것까지 기다렸다가 지움');
    assert.deepEqual([...trashEntries(dir)], [old], '원래 있던 휴지통 항목은 그대로');
    assert.ok(existsSync(join(dir, 'not-openclaw.txt')), '오픈클로 것이 아니면 건드리지 않음');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('a missing trash folder is just empty', () => {
  assert.equal(trashEntries(join(tmpdir(), 'haru-no-such-trash')).size, 0);
  assert.equal(purgeNewTrash(new Set(), {dir: join(tmpdir(), 'haru-no-such-trash'), quietMs: 1, stepMs: 1, wait: () => {}}), 0);
});

test('reads simple config values too, so speed settings are not rewritten every sync', () => {
  assert.equal(parseConfigValue('false\n'), false);
  assert.equal(parseConfigValue('OpenClaw 2026.12.2\n"codex"\n'), 'codex');
  assert.deepEqual(parseConfigValue('note line\n{"a": [1]}\n'), {a: [1]});
  assert.deepEqual(parseConfigValue('[1, 2]'), [1, 2]);
  assert.equal(parseConfigValue('"1d"\n'), ARCHIVE_RETENTION, '보관본 기간도 한 번 맞추면 다시 안 씀');
});
