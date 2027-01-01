/** open-for-write.test.ts — 읽기 전용으로 열린 DB 를 쓰기 연결로 쓰지 않는다. */
import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { Database } from 'bun:sqlite';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openForWrite } from '../runtime/open-for-write';

let dir: string;
let path: string;
const sleep = spyOn(Bun, 'sleepSync');
const warn = spyOn(console, 'warn');
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-open-'));
  path = join(dir, 'a.db');
  const db = new Database(path, { create: true });
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA user_version = 7');
  db.run('CREATE TABLE t (x)');
  db.close();
  sleep.mockReset().mockImplementation(() => undefined);
  warn.mockReset().mockImplementation(() => undefined);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('잠깐 읽기 전용이면 닫고 다시 열어 쓸 수 있는 연결을 준다', () => {
  chmodSync(path, 0o400);
  let opened = 0;
  sleep.mockImplementation(() => { if (sleep.mock.calls.length === 2) chmodSync(path, 0o600); });
  const db = openForWrite(path, () => { opened += 1; });
  db.run('INSERT INTO t VALUES (1)');
  // 읽기 전용인 동안 생긴 -wal(맥)이나 -shm(리눅스)도 읽기 전용이라 본 파일이 풀린 뒤에도 한 번 더 걸린다.
  expect(sleep).toHaveBeenCalledTimes(3);
  expect(opened).toBe(1); // 설정은 쓸 수 있는 연결에만 건다
  expect(db.query('SELECT COUNT(*) AS n FROM t').get()).toEqual({ n: 1 });
  expect(warn).toHaveBeenCalledTimes(1);
  db.close();
});

it('20초 동안 다시 열어도 읽기 전용이면 그대로 쓰지 않고 까닭과 함께 던진다', () => {
  chmodSync(path, 0o400);
  const clock = spyOn(performance, 'now').mockReturnValue(20_000).mockReturnValueOnce(0).mockReturnValueOnce(5_000).mockReturnValueOnce(19_999);
  try {
    expect(() => openForWrite(path)).toThrow('Cannot open the database for writing after 3 tries');
  } finally {
    clock.mockRestore();
  }
  expect(sleep).toHaveBeenCalledTimes(2);
});

// 다른 프로세스가 켜 두어 -wal 과 -shm 이 남아 있을 때. 한 프로세스 안에서는 먼저 연 연결의 것을 함께 써서 거절이 드러나지 않는다.
it.each([['-wal', 0], ['-wal', 0o400], ['-shm', 0], ['-shm', 0o400]])('%s 가 막혀도(권한 %i) 다시 연다', (part, mode) => {
  const other = new Database(path);
  other.run('INSERT INTO t VALUES (1)');
  const child = Bun.spawnSync([process.execPath, '-e', `
    const { chmodSync } = require('node:fs');
    const { openForWrite } = require(${JSON.stringify(join(import.meta.dir, '../runtime/open-for-write.ts'))});
    const part = ${JSON.stringify(path + part)};
    chmodSync(part, ${mode});
    Bun.sleepSync = () => chmodSync(part, 0o600);
    openForWrite(${JSON.stringify(path)}, (db) => db.run('PRAGMA journal_mode = WAL')).run('INSERT INTO t VALUES (2)');
  `], { stderr: 'pipe' });
  expect(child.stderr.toString()).toContain('after 2 tries');
  expect(other.query('SELECT COUNT(*) AS n FROM t').get()).toEqual({ n: 2 });
  other.close();
}, 30_000); // 프로세스를 하나 띄운다

it('남이 쓰는 중이면 기다리거나 다시 열지 않고, 아무것도 바꾸지 않는다', () => {
  const other = new Database(path);
  other.run('BEGIN IMMEDIATE');
  const db = openForWrite(path);
  other.run('ROLLBACK');
  expect(sleep).not.toHaveBeenCalled();
  expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: 7 });
  expect(db.inTransaction).toBe(false);
  db.close();
  other.close();
});

it('망가진 파일은 다시 열지 않고 바로 던진다', () => {
  writeFileSync(path, 'not a database'.repeat(100));
  expect(() => openForWrite(path)).toThrow('file is not a database');
  expect(sleep).not.toHaveBeenCalled();
});
