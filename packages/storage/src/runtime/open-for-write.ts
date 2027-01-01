/**
 * storage/runtime/open-for-write.ts — 쓰려고 DB 를 여는 한 곳
 *
 * 왜 있나: macOS 가 파일 열기를 잠깐 거절하면 SQLite 는 오류 없이 읽기 전용으로 연다. 그 연결로 도는 서버는 멀쩡해 보이는데 기록이 하나도 안 쌓인다.
 * 호출자: connection.ts · archive/archive-proxy-bodies.ts · server runtime/cleanup-ops.ts
 */
import { Database, type SQLiteError } from 'bun:sqlite';
import { chmodSync, statSync } from 'node:fs';

/**
 * 이만큼 지나도 거절되면 그만둔다. 횟수로 세지 않는다 — 막 쓴 파일은 열기 한 번이 5초를 끌다 거절되기도 하고, 바로 거절되기도 한다.
 * 앱이 서버를 기다리는 30초(desktop server-process.js)보다 짧아야 까닭이 시작 실패 창에 보인다.
 */
const GIVE_UP_MS = 20_000;
/** 길게 쉬면 더 늦게 풀린다. 막 쓴 파일로 번갈아 재니 바로 다시 연 쪽은 2~8초, 1초씩 쉰 쪽은 4~43초였다. 바로 다시 열어도 20초를 넘긴 적이 한 번 있다. */
const WAIT_MS = 50;
/** 파일 열기가 거절된 오류인가. 조금 뒤 다시 하면 풀릴 수 있다. 망가진 파일의 오류는 몇 번 해도 같아 넣지 않는다. */
export const isFileDenied = (error: unknown): boolean => /^SQLITE_(READONLY|CANTOPEN|IOERR|PERM|AUTH)/.test((error as SQLiteError | null)?.code ?? '');

/**
 * 정말 쓸 수 있는지 써 보고 되돌린다. BEGIN IMMEDIATE 와 journal_mode = WAL 은 읽기 전용 연결에서도 오류 없이 지나간다.
 * 남이 쓰는 중(SQLITE_BUSY)이면 쓸 수 있는 연결이다 — 읽기 전용은 잠금을 보기 전에 걸린다.
 */
function assertWritable(db: Database): void {
  const { user_version } = db.query('PRAGMA user_version').get() as { user_version: number };
  try {
    db.run('BEGIN IMMEDIATE');
    db.run(`PRAGMA user_version = ${user_version}`);
  } catch (error) {
    if (!(error as SQLiteError).code?.startsWith('SQLITE_BUSY')) throw error;
  } finally {
    if (db.inTransaction) db.run('ROLLBACK');
  }
}

const OWNER_WRITE = 0o200;

/** 읽기 전용일 때 생긴 -wal 과 -shm 은 본 파일이 풀린 뒤에도 읽기 전용으로 남는다. 리눅스에서는 몇 번을 다시 열어도 그것에 걸린다. */
function freeSideFiles(path: string): void {
  const mode = statSync(path, { throwIfNoEntry: false })?.mode ?? 0;
  if (!(mode & OWNER_WRITE)) return;
  for (const side of [`${path}-wal`, `${path}-shm`]) {
    const had = statSync(side, { throwIfNoEntry: false })?.mode;
    if (had === undefined || had & OWNER_WRITE) continue;
    try { chmodSync(side, mode & 0o777); } catch { /* 남의 파일이면 못 바꾼다. 아래에서 까닭과 함께 던진다 */ }
  }
}

/** @param setup 연결마다 거는 PRAGMA 등. 다시 열면 다시 부른다. prepare 로 만든 문장을 남기면 닫아도 연결이 살아 있어 -shm 이 읽기 전용인 채 남는다 — db.run 을 쓴다. */
export function openForWrite(path: string, setup: (db: Database) => void = () => undefined, giveUpMs = GIVE_UP_MS): Database {
  const since = performance.now();
  for (let tries = 1; ; tries++) {
    let db: Database | null = null;
    try {
      db = new Database(path, { create: true });
      // 설정보다 먼저 본다 — journal_mode 를 걸고 나면 같은 거절이 「잠김」이나 「I/O 오류」로 나온다.
      assertWritable(db);
      setup(db);
      if (tries > 1) console.warn(`[SpyglassDB] opened for writing after ${tries} tries: ${path}`);
      return db;
    } catch (error) {
      db?.close();
      if (!isFileDenied(error)) throw error;
      if (performance.now() - since >= giveUpMs) {
        throw new Error(`Cannot open the database for writing after ${tries} tries: ${path}`, { cause: error });
      }
      freeSideFiles(path);
      Bun.sleepSync(WAIT_MS);
    }
  }
}
