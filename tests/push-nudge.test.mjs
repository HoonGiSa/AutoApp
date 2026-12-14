// 홈 '이 기기 알림 켜기' 띠: 언제 띄우는지 (public/home/push-nudge.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {shouldNudge} from '../public/home/push-nudge.js';

test('알림을 쓰는 계정인데 이 기기가 꺼져 있을 때만 띄움', () => {
  assert.equal(shouldNudge({state: 'off', devices: 1}), true, '다른 기기(또는 다시 설치하기 전)에서 켜 둔 계정');
  assert.equal(shouldNudge({state: 'off', location: {guide: true}}), true, '길 안내를 켠 계정');
  assert.equal(shouldNudge({state: 'off', location: {notify: true}}), true);
  assert.equal(shouldNudge({state: 'off'}), false, '알림을 안 쓰는 계정은 조르지 않음');
  assert.equal(shouldNudge({state: 'off', devices: 2, dismissed: true}), false, '닫은 기기');
  for (const state of ['on', 'denied', 'unsupported', 'home-screen']) assert.equal(shouldNudge({state, devices: 3}), false, state);
});

test('홈 화면에 띠와 두 버튼이 있고 처음엔 숨김', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const box = html.match(/<section id="push-nudge"[^>]*>[\s\S]*?<\/section>/)?.[0] || '';
  assert.match(box, /^<section id="push-nudge"[^>]* hidden>/);
  assert.match(box, /data-nudge="on"/);
  assert.match(box, /data-nudge="close"/);
});

test('길 안내 알림 꼬리표는 매번 달라 지난 알림을 조용히 덮지 않음', () => {
  const code = readFileSync(new URL('../modules/transit/commute.mjs', import.meta.url), 'utf8');
  assert.equal((code.match(/tag: `haru-commute-[^`]*\$\{stamp\(\)\}`/g) || []).length, 2);
  assert.match(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), /renotify: Boolean\(data\.tag\)/);
});

test('알림을 누르면 갈 곳을 적어 두고, 화면이 열릴 때·돌아올 때 읽어서 이동함 (워커와 화면이 같은 이름을 씀)', () => {
  const worker = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  const page = readFileSync(new URL('../public/push.js', import.meta.url), 'utf8');
  for (const name of ['haru-open-v1', '/__haru-open']) {
    assert.ok(worker.includes(`'${name}'`), `sw.js ${name}`);
    assert.ok(page.includes(`'${name}'`), `push.js ${name}`);
  }
  assert.ok(worker.includes("open.postMessage({type: 'haru-open', url: target.href});"));
  assert.ok(page.includes("visibilitychange") && page.includes('followOpen(true)'));
});
