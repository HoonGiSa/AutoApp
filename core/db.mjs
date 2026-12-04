import {randomBytes} from 'node:crypto';
import {mkdirSync, readdirSync, readFileSync, rmSync, existsSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';

// 하루의 데이터 저장소(SQLite, Node 24 내장 node:sqlite)입니다.
// - DB는 파일 하나(기본 data/haru.db, git 제외)입니다. 테스트는 ':memory:'를 씁니다.
// - 표 구조는 core/migrations/NNN-이름.sql 파일로만 바꿉니다. 열 때 아직 적용 안 된 번호만 차례로 적용합니다.
//   이미 적용된 파일은 고치지 않고, 바꿀 일이 있으면 다음 번호 파일을 새로 만듭니다.
// - SQL은 이 파일과 각 저장소 코드(core/*-store.mjs, modules/<id>/store.mjs)에만 둡니다.
//   나중에 다른 DB로 옮길 때 그 부분만 고치면 되도록 화면·API 코드에서 SQL을 직접 쓰지 않습니다.
//
// 지켜야 할 약속 (나중에 바꾸기 어려운 것들)
// - ID: 추측할 수 없는 무작위 문자열(newId). 순번은 밖으로 드러나지 않는 내부 표(사용 기록)에만.
// - 시간: UTC 밀리초 정수(Date.now()). 한국 시간 변환은 화면에서만.
// - 계정은 지우지 않고 status를 바꿉니다 (기록이 누구 것인지 남도록).
// - 표는 STRICT(자료형 엄격)로 만듭니다. 늘어날 수 있는 값(역할·로그인 방법 등)은 CHECK로 묶지 않고 코드에서 검사합니다
//   (SQLite는 CHECK를 바꾸려면 표를 새로 만들어야 해서).

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const DEFAULT_DB_PATH = join(ROOT, 'data', 'haru.db');
const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url));
const MIGRATION_FILE = /^(\d{3})-[a-z0-9-]+\.sql$/;

// 128비트 무작위 ID (URL에 써도 안전한 22글자).
export function newId() {
  return randomBytes(16).toString('base64url');
}

export function openDb(path = DEFAULT_DB_PATH, {migrationsDir = MIGRATIONS_DIR} = {}) {
  if (path !== ':memory:') mkdirSync(dirname(path), {recursive: true});
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate(db, migrationsDir);
  return db;
}

export function schemaVersion(db) {
  return db.prepare('PRAGMA user_version').get().user_version;
}

export function readMigrations(dir = MIGRATIONS_DIR) {
  const files = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
  return files.map((name, index) => {
    const match = MIGRATION_FILE.exec(name);
    if (!match) throw new Error(`변경 파일 이름은 001-이름.sql 형식이어야 합니다: ${name}`);
    const version = Number(match[1]);
    if (version !== index + 1) throw new Error(`변경 파일 번호가 빠지거나 겹쳤습니다: ${name}`);
    return {version, name, sql: readFileSync(join(dir, name), 'utf8')};
  });
}

// 아직 적용 안 된 변경 파일을 하나씩 트랜잭션으로 적용합니다. 실패하면 그 파일은 통째로 취소됩니다.
export function migrate(db, dir = MIGRATIONS_DIR) {
  const current = schemaVersion(db);
  const migrations = readMigrations(dir);
  if (current > migrations.length) {
    throw new Error(`DB가 코드보다 새 버전입니다 (DB ${current}, 코드 ${migrations.length}). 최신 코드를 받으세요.`);
  }
  const applied = [];
  for (const {version, name, sql} of migrations) {
    if (version <= current) continue;
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`변경 파일 적용 실패: ${name} (${error.message})`);
    }
    applied.push(name);
  }
  return applied;
}

// 하루에 한 번 실행 중인 DB를 안전하게 복사합니다 (VACUUM INTO). 같은 날 두 번째부터는 건너뜁니다.
// 파일 이름은 한국 날짜 기준 haru-YYYY-MM-DD.db, 최근 keep개만 남깁니다.
export function backupDb(db, dir, {keep = 14, now = new Date()} = {}) {
  mkdirSync(dir, {recursive: true});
  const day = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul'}).format(now);
  const target = join(dir, `haru-${day}.db`);
  let created = false;
  if (!existsSync(target)) {
    db.prepare('VACUUM INTO ?').run(target);
    created = true;
  }
  const backups = readdirSync(dir).filter(name => /^haru-\d{4}-\d{2}-\d{2}\.db$/.test(name)).sort();
  const removed = backups.slice(0, Math.max(0, backups.length - keep));
  for (const name of removed) rmSync(join(dir, name));
  return {file: target, created, removed};
}
