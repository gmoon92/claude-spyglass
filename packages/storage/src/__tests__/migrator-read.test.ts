/** migrator-read.test.ts — SQL 파일을 잠깐 못 열면 다시 읽고, 끝내 못 열면 아무것도 적용하지 않고 멈춘다. */
import { afterAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAgain } from '../migrator';

const failing = (code: string, times: number) => {
  let calls = 0;
  const read = (): string => {
    if (++calls <= times) throw Object.assign(new Error(code), { code });
    return 'sql';
  };
  return { read, calls: () => calls };
};

describe('readAgain', () => {
  test('잠깐 못 열면 다시 읽는다', () => {
    for (const code of ['EPERM', 'EBUSY']) expect(readAgain(failing(code, 2).read, [0, 0])).toBe('sql');
  });
  test('끝내 못 열면 그 오류를 던진다', () => {
    const f = failing('EPERM', 99);
    expect(() => readAgain(f.read, [0, 0])).toThrow('EPERM');
    expect(f.calls()).toBe(3);
  });
  test('없는 파일은 기다리지 않는다', () => {
    const f = failing('ENOENT', 99);
    expect(() => readAgain(f.read, [0, 0])).toThrow('ENOENT');
    expect(f.calls()).toBe(1);
  });
});

describe('적용하기 전에 모두 읽는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'migrator-read-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test('뒤의 파일을 못 읽으면 앞의 파일도 적용하지 않는다', () => {
    writeFileSync(join(dir, '001-a.sql'), 'CREATE TABLE a (x INTEGER);');
    writeFileSync(join(dir, '002-b.sql'), 'CREATE TABLE b (x INTEGER);');
    chmodSync(join(dir, '002-b.sql'), 0o000);
    const file = join(dir, 'x.db');
    // 읽을 폴더는 불러올 때 정해져 따로 띄운다.
    const run = () => Bun.spawnSync([process.execPath, '-e', `
      const { Database } = await import('bun:sqlite');
      const { runMigrations } = await import(${JSON.stringify(join(import.meta.dir, '../migrator.ts'))});
      runMigrations(new Database(${JSON.stringify(file)}));
    `], { env: { ...process.env, HOME: dir, SPYGLASS_MIGRATIONS_ROOT: dir } });
    const tables = () => new Database(file).query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all();

    const failed = run();
    expect(failed.exitCode).not.toBe(0);
    expect(failed.stderr.toString()).toContain('002-b.sql');
    expect(tables()).toEqual([]);

    chmodSync(join(dir, '002-b.sql'), 0o644);
    expect(run().exitCode).toBe(0);
    expect(tables()).toEqual([{ name: 'a' }, { name: 'b' }]);
  });
});
