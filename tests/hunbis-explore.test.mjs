import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {createExplore, SERVICES, startText} from '../core/hunbis/explore.mjs';
import {createPrefetcher} from '../core/hunbis/prefetch.mjs';
import {createSettingsStore} from '../core/settings-store.mjs';
import {startText as screenStartText} from '../public/hunbis/explore.js';

function setup({features = ['hunbis', 'schedule', 'calendar', 'transit', 'weather'], boxes = 0, devices = 0} = {}) {
  const db = openDb(':memory:');
  const store = createAccountStore(db);
  const account = store.createAccount({email: 'me@example.com', name: '나', role: 'member', features, provider: 'google', subject: 's1'});
  const t = {db, account: store.getAccount(account.id), boxes, devices, settings: createSettingsStore(db)};
  t.explore = createExplore({db, featureNames: {schedule: '예약', calendar: '캘린더'}, mailBoxes: () => t.boxes, pushDevices: () => t.devices});
  t.of = id => t.explore.list(t.account).find(service => service.id === id);
  return t;
}

test('the services are listed with what is left to prepare for this account', () => {
  const t = setup();
  assert.deepEqual(t.explore.list(t.account).map(service => service.name),
    ['알림 설정', '브리핑', '모니터링', '메일 정리 및 요약', '문서 작성 및 수정', '미니앱 만들기', '물건 구매', '일정 관리', '대중교통 길 안내', '날씨 안내']);
  // 알림은 알림 켠 기기가, 메일은 메일 연결이 꼭 필요
  assert.equal(t.of('notice').ready, false);
  assert.equal(t.of('mail').ready, false);
  assert.match(t.of('mail').checks[0].how, /하루가 대신 연결/);
  assert.equal(t.of('docs').ready, true);
  assert.equal(t.of('briefing').ready, true, '있으면 좋은 준비는 없어도 쓸 수 있음');
  assert.deepEqual(t.of('briefing').checks.map(check => [check.id, check.required, check.ok]), [['push', false, false]]);

  t.boxes = 1;
  t.devices = 2;
  t.settings.set(t.account.id, 'commute-pilot-trips-v2', JSON.stringify([{id: 'a'}]), 1);
  t.settings.set(t.account.id, 'haru-weather-places-v1', JSON.stringify([{name: '서울'}]), 1);
  t.settings.set(t.account.id, 'haru-location-v1', JSON.stringify({guide: true}), 1);
  assert.ok(t.explore.list(t.account).every(service => service.ready && service.checks.every(check => check.ok)));
});

test('a service without its feature permission is shown as blocked', () => {
  const t = setup({features: ['hunbis', 'weather']});
  assert.deepEqual([t.of('notice').allowed, t.of('notice').ready], [false, false]);
  assert.match(t.of('notice').blocked, /예약 기능.*관리자/);
  assert.equal(t.of('weather').allowed, true);
  assert.equal(t.of('docs').allowed, true);
});

test('Haru gets the list short, and one service in detail with how to prepare', () => {
  const t = setup();
  const [tool] = t.explore.toolModule.tools;
  assert.equal(tool.readOnly, true);
  const all = tool.run({args: {}, account: t.account});
  assert.equal(all.services.length, SERVICES.length);
  assert.equal(all.services.find(s => s.id === 'mail').state, '준비 필요');
  assert.equal(all.services[0].facts, undefined);
  const mail = tool.run({args: {id: 'mail'}, account: t.account}).services;
  assert.equal(mail.length, 1);
  assert.match(mail[0].facts, /hunbis_work_start/);
  assert.deepEqual(mail[0].todo.map(item => [item.what, item.need]), [['메일 연결', '꼭 필요']]);
  assert.ok(mail[0].examples.length);
});

test('asking what Haru can do, or picking a service in the explore screen, brings the list along', async () => {
  const t = setup();
  const [tool] = t.explore.toolModule.tools;
  assert.equal(tool.prefetch({text: '내일 날씨 어때?'}), null);
  assert.deepEqual(tool.prefetch({text: '하루야 뭘 할 수 있어?'}), {});
  assert.deepEqual(tool.prefetch({text: startText('메일 정리 및 요약')}), {id: 'mail'});
  assert.equal(startText('브리핑'), screenStartText('브리핑'), '화면이 보내는 말과 서버가 아는 말이 같음');

  // 기능 모듈이 아닌 도구 묶음도 미리 챙기기에 더해짐
  const prefetch = createPrefetcher({db: t.db, modules: [], log: {}});
  assert.equal(prefetch.enabled, false);
  prefetch.add(t.explore.toolModule);
  assert.equal(prefetch.enabled, true);
  const extra = await prefetch.gather(t.account, startText('브리핑'));
  assert.match(extra, /hunbis_services \{"id":"briefing"\}/);
  assert.match(extra, /schedule_briefing_add/);
});
