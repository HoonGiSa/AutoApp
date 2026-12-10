import assert from 'node:assert/strict';
import test from 'node:test';
import {Readable} from 'node:stream';
import {createAccountStore} from '../core/account-store.mjs';
import {openDb} from '../core/db.mjs';
import {createLocationRoutes, LOCATION_KEY, LOCATION_SCOPE, toLocationEvent} from '../core/location.mjs';
import {createSettingsStore} from '../core/settings-store.mjs';
import {buildConfig, configLink, eventText, placesFromTrips, removedSince, sentOf} from '../public/settings/location/config.js';

// 위치 사건 받기 (/api/location/...): 폰의 위치 앱(OwnTracks)이 보낸 것에서 좌표는 버리고 사건만 남김

const NOW = Date.UTC(2026, 11, 10, 0, 0, 0);

function setup() {
  const db = openDb(':memory:');
  const store = createAccountStore(db);
  const make = (name, features) => store.createAccount({email: `${name}@test.kr`, name, role: 'member', features, provider: 'google', subject: name});
  const me = make('나', ['transit']);
  const guest = make('손님', ['weather']);
  const sent = [];
  const handled = []; // onEvent로 넘어간 것 (길 안내 알림 쪽)
  let clock = NOW;
  const {routes} = createLocationRoutes({db, notify: (userId, note) => sent.push({userId, ...note}), onEvent: info => { handled.push(info); }, now: () => clock, log: {log() {}, error() {}}});
  const route = (method, path) => routes.find(r => r.method === method && r.path === path);
  const post = (authorization, payload) => route('POST', '/api/location/owntracks').handle({
    req: Object.assign(Readable.from(payload === undefined ? [] : [Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload))]), {headers: authorization ? {authorization} : {}}),
  });
  const basic = token => `Basic ${Buffer.from(`haru:${token}`).toString('base64')}`;
  const makeToken = account => route('POST', '/api/location/token').handle({account, body: {name: '내 아이폰'}});
  const events = account => route('GET', '/api/location/events').handle({account}).events;
  return {db, store, me, guest, route, post, basic, makeToken, events, sent, handled, tick: ms => { clock += ms; }};
}

test('a region enter or leave is kept without coordinates', async () => {
  const {db, me, post, basic, makeToken, events} = setup();
  const {token} = makeToken(me);
  const at = NOW / 1000 - 20;
  assert.deepEqual(await post(basic(token), {_type: 'transition', event: 'leave', desc: '집', tst: at, lat: 37.123456, lon: 127.123456, acc: 14.6, t: 'c'}), []);
  assert.deepEqual(await post(`Bearer ${token}`, {_type: 'location', tst: at + 5, lat: 37.2, lon: 127.2, acc: 30, conn: 'm', inregions: ['회사']}), []);
  assert.deepEqual(await post(basic(token), {_type: 'location', tst: at + 9, lat: 37.2, lon: 127.2, t: 'p'}), []);

  const list = events(me);
  assert.deepEqual(list.map(e => [e.kind, e.place]), [['ping', ''], ['move', '회사'], ['leave', '집']]);
  assert.equal(list[2].at, at * 1000);
  assert.equal(list[2].receivedAt, NOW);
  assert.equal(list[2].detail, '{"acc":15}');
  assert.equal(list[1].detail, '{"acc":30,"conn":"m"}');
  const everything = JSON.stringify(db.prepare('SELECT * FROM location_events').all());
  assert.doesNotMatch(everything, /37\.|127\./, '좌표는 어디에도 남지 않음');
});

test('the same event sent again, empty bodies and other message types are ignored', async () => {
  const {me, post, basic, makeToken, events} = setup();
  const {token} = makeToken(me);
  const message = {_type: 'transition', event: 'enter', desc: '회사', tst: NOW / 1000 - 3};
  await post(basic(token), message);
  await post(basic(token), message);
  assert.deepEqual(await post(basic(token)), []);
  assert.deepEqual(await post(basic(token), {_type: 'waypoint', desc: '집', lat: 37.1, lon: 127.1}), []);
  assert.deepEqual(await post(basic(token), {_type: 'transition', event: 'dwell', desc: '집'}), []);
  assert.deepEqual(await post(basic(token), [1, 2]), []);
  assert.equal(events(me).length, 1);
  await assert.rejects(post(basic(token), '{broken'), error => error.status === 400);
});

test('only a location token of an account with transit gets in', async () => {
  const {store, me, guest, route, post, basic, makeToken, events} = setup();
  const message = {_type: 'transition', event: 'enter', desc: '집', tst: NOW / 1000};
  await assert.rejects(post('', message), error => error.status === 401);
  await assert.rejects(post(basic('haru_nope'), message), error => error.status === 401);
  for (const scope of ['siri', 'widget', 'hunbis']) {
    const other = store.createDeviceToken(me.id, {name: '다른 토큰', scopes: [scope]});
    await assert.rejects(post(basic(other.token), message), error => error.status === 401, `${scope} 토큰으로는 못 보냄`);
  }
  assert.throws(() => makeToken(guest), error => error.status === 403);
  const stale = store.createDeviceToken(guest.id, {name: '옛 토큰', scopes: [LOCATION_SCOPE]});
  await assert.rejects(post(basic(stale.token), message), error => error.status === 403);

  const made = makeToken(me);
  await post(basic(made.token), message);
  assert.equal(events(me).length, 1);
  assert.equal(events(guest).length, 0, '남의 사건은 안 보임');
  const list = route('GET', '/api/location/tokens').handle({account: me}).tokens;
  assert.deepEqual(list.map(t => t.name), ['내 아이폰'], '다른 종류 토큰은 목록에 없음');
  assert.equal(JSON.stringify(list).includes(made.token), false, '원문은 다시 안 보여 줌');
  route('POST', '/api/location/revoke').handle({account: me, body: {id: list[0].id}});
  await assert.rejects(post(basic(made.token), message), error => error.status === 401);
  assert.throws(() => route('POST', '/api/location/revoke').handle({account: me, body: {id: 'nope'}}), error => error.status === 404);

  for (let i = 0; i < 5; i += 1) makeToken(me);
  assert.throws(() => makeToken(me), error => error.status === 400);
  assert.equal(route('POST', '/api/location/events/clear').handle({account: me}).removed, 1);
});

test('a phone alert goes out on enter and leave only when the account turned it on', async () => {
  const {db, me, post, basic, makeToken, sent, tick} = setup();
  const {token} = makeToken(me);
  await post(basic(token), {_type: 'transition', event: 'leave', desc: '집', tst: NOW / 1000});
  assert.equal(sent.length, 0, '기본은 알림 없음');

  createSettingsStore(db).set(me.id, LOCATION_KEY, JSON.stringify({notify: true}), NOW);
  tick(5 * 60_000);
  await post(basic(token), {_type: 'transition', event: 'enter', desc: '회사', tst: NOW / 1000 + 60}); // 4분 늦게 닿음
  await post(basic(token), {_type: 'location', tst: NOW / 1000 + 90, lat: 37.1, lon: 127.1});
  assert.equal(sent.length, 1, '이동·확인 신호로는 알리지 않음');
  assert.equal(sent[0].userId, me.id);
  assert.equal(sent[0].title, '위치 · 회사 도착');
  assert.equal(sent[0].body, '09:01 (서버에는 4분 뒤 도착)');

  // 하루에서 뺀 장소의 구역이 폰에 남아 있어도 알리지 않음 (지금 넣어 둔 구역만)
  createSettingsStore(db).set(me.id, LOCATION_KEY, JSON.stringify({notify: true, sent: [{name: '회사', tst: 1, rid: 'haru1'}]}), NOW);
  await post(basic(token), {_type: 'transition', event: 'enter', desc: '옛 회사', tst: NOW / 1000 + 200});
  assert.equal(sent.length, 1, '목록에 없는 구역은 알림 없음');
  await post(basic(token), {_type: 'transition', event: 'leave', desc: '회사', tst: NOW / 1000 + 260});
  assert.equal(sent.length, 2);
  assert.equal(sent[1].title, '위치 · 회사 출발');
});

test('enter and leave of current regions are handed on for the commute guide, without making the phone wait', async () => {
  const {db, me, post, basic, makeToken, sent, handled} = setup();
  const {token} = makeToken(me);
  const prefs = {notify: true, guide: true, sent: [{name: '회사', tst: 1, rid: 'haru1'}, {name: '퇴근 환승1', tst: 2, rid: 'haru2', transfer: {trip: 't1', ride: 1, at: '시청'}}]};
  createSettingsStore(db).set(me.id, LOCATION_KEY, JSON.stringify(prefs), NOW);
  await post(basic(token), {_type: 'transition', event: 'leave', desc: '회사', tst: NOW / 1000 - 5});
  await post(basic(token), {_type: 'transition', event: 'enter', desc: '퇴근 환승1', tst: NOW / 1000 - 2});
  await post(basic(token), {_type: 'transition', event: 'enter', desc: '옛 회사', tst: NOW / 1000 - 1});
  await post(basic(token), {_type: 'location', tst: NOW / 1000, lat: 37.1, lon: 127.1});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(handled.map(h => [h.event.kind, h.event.place]), [['leave', '회사'], ['enter', '퇴근 환승1']], '뺀 장소·위치 보고는 안 넘김');
  assert.equal(handled[0].account.id, me.id);
  assert.equal(handled[1].prefs.guide, true);
  assert.deepEqual(handled[1].recent.map(e => e.place), ['퇴근 환승1', '회사'], '최근 사건(방금 것 포함)을 함께 넘김');
  assert.equal(handled[1].receivedAt, NOW);
  assert.deepEqual(sent.map(s => s.title), ['위치 · 회사 출발'], '시험용 알림은 환승 구역을 뺌');
});

test('toLocationEvent keeps the device time but never a time from the future', () => {
  assert.equal(toLocationEvent({_type: 'location', tst: (NOW + 3_600_000) / 1000}, NOW).at, NOW + 60_000);
  assert.equal(toLocationEvent({_type: 'location'}, NOW).at, NOW);
  assert.equal(toLocationEvent({_type: 'transition', event: 'enter', desc: '  우리\n집  ', tst: 10}, NOW).place, '우리 집');
  assert.equal(toLocationEvent(null, NOW), null);
});

test('the app setup link carries the address, the token and the picked regions', () => {
  const trips = [
    {id: 'a', name: '출근', origin: {name: '집', address: '', x: '127.1', y: '37.1'}, destination: {name: '회사', address: '', x: 127.2, y: 37.2}},
    {id: 'b', name: '퇴근', origin: {name: '회사', address: '', x: 127.2, y: 37.2}, destination: {name: '집', address: '', x: '127.1', y: '37.1'}, via: {name: '마트', address: '', x: 127.3, y: 37.3}},
    {id: 'c', name: '깨진 길', origin: {name: '', x: 1, y: 1}, destination: {name: '어딘가', x: '', y: ''}},
  ];
  const places = placesFromTrips(trips);
  assert.deepEqual(places, [{name: '집', lat: 37.1, lon: 127.1}, {name: '회사', lat: 37.2, lon: 127.2}, {name: '마트', lat: 37.3, lon: 127.3}]);
  assert.deepEqual(placesFromTrips(null), []);

  const config = buildConfig({origin: 'https://haru.example', token: 'haru_abc', places: places.slice(0, 2)});
  assert.equal(config.mode, 3, 'HTTP 방식');
  assert.equal(config.monitoring, 1, '큰 이동만');
  assert.equal(config.url, 'https://haru.example/api/location/owntracks');
  assert.equal(config.password, 'haru_abc');
  assert.deepEqual(config.waypoints.map(w => [w._type, w.desc, w.lat, w.lon, w.rad]), [['waypoint', '집', 37.1, 127.1, 150], ['waypoint', '회사', 37.2, 127.2, 150]]);
  assert.equal(new Set(config.waypoints.map(w => w.tst)).size, 2, '구역마다 다른 tst (앱이 이것으로 구분)');
  const again = buildConfig({origin: 'https://haru.example', token: '', places: [{name: '우리 집', lat: 37.1, lon: 127.1}]});
  assert.deepEqual(Object.keys(again), ['_type', 'notificationEvents', 'waypoints'], '토큰이 없으면 구역과 앱 자체 알림 끄기만 (앱의 다른 설정은 안 건드림)');
  assert.equal(config.notificationEvents, false, '구역을 드나들 때 앱이 직접 띄우는 알림은 끔');
  assert.equal(again.waypoints[0].tst, config.waypoints[0].tst, '같은 장소는 다시 넣어도 같은 번호 → 중복 구역이 안 생김');
  assert.equal(again.waypoints[0].rid, config.waypoints[0].rid);
  assert.match(again.waypoints[0].rid, /^haru[0-9a-f]+$/);

  // 지난번에 넣은 구역이 이번에 빠졌으면 잘못된 좌표로 보내 앱이 지우게 함
  const sent = sentOf(places);
  assert.deepEqual(Object.keys(sent[0]), ['name', 'tst', 'rid'], '기억하는 것에 좌표는 없음');
  assert.deepEqual(removedSince(sent, places), []);
  const gone = removedSince([...sent, {name: '깨진 것', rid: 'x'}, null], places.slice(0, 2));
  assert.deepEqual(gone.map(g => g.name), ['마트']);
  assert.deepEqual(removedSince(undefined, places), []);
  const cleanup = buildConfig({origin: '', token: '', places: places.slice(0, 2), removed: gone});
  assert.deepEqual(cleanup.waypoints.map(w => [w.desc, w.lat]), [['집', 37.1], ['회사', 37.2], ['마트', 999]]);
  assert.equal(cleanup.waypoints[2].rid, sent[2].rid);

  const link = configLink(config);
  assert.match(link, /^owntracks:\/\/\/config\?inline=[A-Za-z0-9%]+$/);
  const decoded = JSON.parse(Buffer.from(decodeURIComponent(link.split('inline=')[1]), 'base64').toString('utf8'));
  assert.deepEqual(decoded, config, '한글 구역 이름도 그대로 돌아옴');
});

test('an event line says what happened, when, and how late it arrived', () => {
  const at = new Date(2026, 11, 10, 8, 5).getTime();
  assert.deepEqual(eventText({kind: 'leave', place: '집', detail: '{"acc":15,"conn":"m"}', at, receivedAt: at + 4000}), {title: '집 출발', detail: '12/10 08:05 · 정확도 15m · 모바일'});
  assert.deepEqual(eventText({kind: 'ping', place: '', detail: 'x', at, receivedAt: at + 180_000}), {title: '확인 신호', detail: '12/10 08:05 · 3분 늦게 도착'});
});
