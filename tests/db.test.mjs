import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {backupDb, migrate, newId, openDb, readMigrations, schemaVersion} from '../core/db.mjs';
import {startDatabase} from '../server.mjs';

const TABLES = ['audit_log', 'briefing_items', 'briefings', 'calendar_events', 'calendar_members', 'calendar_reminders', 'calendars', 'chat_conversations', 'chat_files', 'chat_messages', 'device_tokens', 'invites', 'location_events', 'login_methods', 'mail_accounts', 'mini_ai_uses', 'mini_alarms', 'mini_apps', 'mini_grants', 'mini_members', 'mini_quiet', 'mini_versions', 'push_subscriptions', 'schedules', 'sessions', 'user_features', 'user_settings', 'users', 'watches'];

// 임시 폴더. Windows는 열린 DB 파일을 지울 수 없어서, 함께 넘긴 DB들을 먼저 닫고 지웁니다.
function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'haru-db-'));
  const open = [];
  t.after(() => {
    for (const db of open) if (db.isOpen) db.close();
    rmSync(dir, {recursive: true, force: true});
  });
  return {dir, track: db => (open.push(db), db)};
}

function addUser(db, email = 'a@example.com') {
  const id = newId();
  db.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)').run(id, email, '이름', Date.now());
  return id;
}

test('a fresh DB gets every migration and the account tables, all STRICT', () => {
  const db = openDb(':memory:');
  assert.equal(schemaVersion(db), readMigrations().length);
  const tables = db.prepare("SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  assert.deepEqual(tables.map(t => t.name), TABLES);
  for (const table of tables) assert.equal(table.strict, 1, `${table.name}는 STRICT여야 함`);
  assert.deepEqual(migrate(db), [], '두 번째 적용은 아무것도 안 함');
});

test('the schema enforces foreign keys, types and uniqueness', () => {
  const db = openDb(':memory:');
  const user = addUser(db, 'Kim@Example.com');
  const now = Date.now();
  assert.throws(() => addUser(db, 'kim@example.com'), /UNIQUE/, '이메일은 대소문자 구분 없이 하나');
  assert.throws(() => db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
    .run('h', 'no-such-user', now, now, now), /FOREIGN KEY/);
  assert.throws(() => db.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)')
    .run(newId(), 'b@example.com', 'b', 'yesterday'), /cannot store TEXT value in INTEGER column/);
  const login = db.prepare('INSERT INTO login_methods (id, user_id, provider, subject, created_at) VALUES (?, ?, ?, ?, ?)');
  login.run(newId(), user, 'google', 'sub-1', now);
  assert.throws(() => login.run(newId(), user, 'google', 'sub-1', now), /UNIQUE/, '같은 구글 계정은 한 번만 연결');
  assert.equal(db.prepare('SELECT role, status FROM users WHERE id = ?').get(user).role, 'member');
});

test('a failing migration is rolled back whole, and broken numbering is refused', t => {
  const {dir} = tempDir(t);
  writeFileSync(join(dir, '001-first.sql'), 'CREATE TABLE a (x INTEGER) STRICT;');
  writeFileSync(join(dir, '002-broken.sql'), 'CREATE TABLE b (x INTEGER) STRICT; INSERT INTO nowhere VALUES (1);');
  const blank = new DatabaseSync(':memory:'); // 내장 변경 파일 없이 시험용 파일만 적용
  assert.throws(() => migrate(blank, dir), /002-broken\.sql/);
  assert.equal(schemaVersion(blank), 1, '001만 적용된 상태로 남음');
  assert.equal(blank.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 'b'").get().n, 0, '002의 앞부분도 취소됨');

  writeFileSync(join(dir, '004-gap.sql'), 'SELECT 1;');
  assert.throws(() => readMigrations(dir), /번호가 빠지거나 겹쳤습니다/);
  rmSync(join(dir, '004-gap.sql'));
  writeFileSync(join(dir, 'oops.sql'), 'SELECT 1;');
  assert.throws(() => readMigrations(dir), /001-이름\.sql 형식/);

  blank.exec('PRAGMA user_version = 99');
  rmSync(join(dir, 'oops.sql'));
  assert.throws(() => migrate(blank, dir), /코드보다 새 버전/);
});

test('backup copies once per Korean day and keeps only the newest files', t => {
  const {dir, track} = tempDir(t);
  const db = track(openDb(join(dir, 'haru.db')));
  addUser(db);
  const backups = join(dir, 'backups');
  // 한국 날짜: UTC 12-04 16:00 = 한국 12-05 01:00
  const first = backupDb(db, backups, {keep: 2, now: new Date('2026-12-04T16:00:00Z')});
  assert.ok(first.created);
  assert.match(first.file, /haru-2026-12-05\.db$/);
  const copy = new DatabaseSync(first.file);
  assert.equal(copy.prepare('SELECT count(*) n FROM users').get().n, 1, '백업에 데이터가 들어 있음');
  copy.close();
  assert.equal(backupDb(db, backups, {keep: 2, now: new Date('2026-12-05T10:00:00Z')}).created, false, '같은 날은 한 번만');
  backupDb(db, backups, {keep: 2, now: new Date('2026-12-06T10:00:00Z')});
  const third = backupDb(db, backups, {keep: 2, now: new Date('2026-12-07T10:00:00Z')});
  assert.deepEqual(third.removed, ['haru-2026-12-05.db']);
  assert.deepEqual(readdirSync(backups).sort(), ['haru-2026-12-06.db', 'haru-2026-12-07.db']);
});

test('starting the server prepares the DB file and today\'s backup', t => {
  const {dir, track} = tempDir(t);
  const db = track(startDatabase(join(dir, 'haru.db')));
  assert.equal(schemaVersion(db), readMigrations().length);
  assert.equal(readdirSync(join(dir, 'backups')).length, 1);
  assert.ok(existsSync(join(dir, 'haru.db')));
});

test('IDs are 128-bit random URL-safe strings', () => {
  const ids = new Set(Array.from({length: 1000}, newId));
  assert.equal(ids.size, 1000);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{22}$/);
});
