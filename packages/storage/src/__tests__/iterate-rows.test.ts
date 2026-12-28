import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { iterateRows } from '../runtime/iterate-rows';

const PACKAGES = join(import.meta.dir, '../../..');
const SQL = 'SELECT a FROM t ORDER BY a LIMIT ?';

describe('iterateRows', () => {
  let dir: string;
  let writer: Database;
  let reader: Database;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'iterate-rows-'));
    writer = new Database(join(dir, 'a.db'));
    writer.run('PRAGMA journal_mode = WAL');
    writer.run('CREATE TABLE t(a)');
    for (let i = 0; i < 100; i++) writer.run('INSERT INTO t VALUES (?)', [i]);
    reader = new Database(join(dir, 'a.db'), { readonly: true });
  });
  afterEach(() => {
    reader.close();
    writer.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** 읽는 연결이 방금 쓴 것을 보고, WAL 을 비울 수 있다 — 읽던 문장이 남아 있으면 둘 다 안 된다. */
  const expectReleased = () => {
    const { n } = writer.query('SELECT COUNT(*) AS n FROM t').get() as { n: number };
    writer.run('INSERT INTO t VALUES (1000)');
    expect(reader.query('SELECT COUNT(*) AS n FROM t').get()).toEqual({ n: n + 1 });
    expect(writer.query('PRAGMA wal_checkpoint(TRUNCATE)').get()).toMatchObject({ busy: 0 });
  };

  it('끝까지 읽는다', () => {
    expect([...iterateRows<{ a: number }>(reader, SQL, 3)]).toEqual([{ a: 0 }, { a: 1 }, { a: 2 }]);
    expectReleased();
  });

  it('도중에 멈추기를 되풀이해도 그 연결이 새 기록을 본다', () => {
    for (let round = 0; round < 3; round++) {
      for (const r of iterateRows<{ a: number }>(reader, SQL, 50)) if (r.a === 3) break;
      expectReleased();
    }
  });

  it('도중에 던져도 그 연결이 새 기록을 본다', () => {
    expect(() => { for (const _ of iterateRows(reader, SQL, 50)) throw new Error('멈춤'); }).toThrow('멈춤');
    expectReleased();
  });
});

it('제품 코드는 iterate() 를 직접 부르지 않고 iterateRows 를 쓴다', () => {
  const offenders = readdirSync(PACKAGES).flatMap((pkg) => {
    const src = join(PACKAGES, pkg, 'src');
    let files: string[];
    try { files = readdirSync(src, { recursive: true }) as string[]; } catch { return []; }
    return files
      .filter((f) => /\.tsx?$/.test(f) && !f.includes('__tests__') && !f.endsWith('iterate-rows.ts'))
      .filter((f) => /\.iterate\s*\(/.test(readFileSync(join(src, f), 'utf8')))
      .map((f) => `${pkg}/src/${f}`);
  });
  expect(offenders).toEqual([]);
});
