/**
 * 세션 proxy 요청 목록의 payload_readable — [대화] 탭이 처음 고를 요청을 정하는 표지(5.0.0 S4, 디자이너 4 대조).
 *
 * 세션 2707a413(455건)은 마지막 요청 원본이 보관 파일에 없어 첫 화면이 빨간 '요청 원본을 읽지 못했습니다' 였다.
 * 목록이 행마다 원본을 읽을 수 있는지 알려 주면 화면이 읽을 수 있는 가장 최근 요청을 고른다. 본문은 열지 않고 판단한다:
 *  - 레거시 payload BLOB 이 있으면 읽을 수 있음
 *  - CAS(chunks/v2): 조각 목록(payload_manifest)이 비어 있지 않으면
 *  - 보관(archive/v1): archive_index 의 파일이 보관 폴더에 있으면(파일이 없으면 읽지 못함)
 *  - 본문이 하나도 없으면 읽지 못함
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrations } from '../migrator';
import { getProxyRequestsBySession } from '../queries/proxy';

let dir: string;
let db: Database;
const ins = (id: string, ts: number, payload: Uint8Array | null, algo: string | null, manifest: string | null) =>
  db.query(`INSERT INTO proxy_requests (id, timestamp, method, path, session_id, payload, payload_manifest_algo, payload_manifest)
            VALUES (?, ?, 'POST', '/v1/messages', 's', ?, ?, ?)`).run(id, ts, payload, algo, manifest);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-proxy-readable-'));
  db = new Database(join(dir, 'spyglass.db'));
  runMigrations(db);
  mkdirSync(join(dir, 'archive'));
  writeFileSync(join(dir, 'archive', '2026-11-23.proxy_bodies.db'), '');
  ins('legacy', 1, new Uint8Array([1, 2]), null, null);
  ins('cas', 2, null, 'chunks/v2', '11,12');
  ins('cas-empty', 3, null, 'chunks/v2', '');
  ins('arch-ok', 4, null, 'archive/v1', null);
  ins('arch-gone', 5, null, 'archive/v1', null);
  ins('arch-noidx', 6, null, 'archive/v1', null);
  ins('nobody', 7, null, null, null);
  const idx = db.query(`INSERT INTO archive_index (src_table, row_id, session_id, timestamp, archive_file) VALUES ('proxy_bodies', ?, 's', ?, ?)`);
  idx.run('arch-ok', 4, '2026-11-23.proxy_bodies.db');
  idx.run('arch-gone', 5, '2026-11-15.proxy_bodies.db');
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('getProxyRequestsBySession — payload_readable', () => {
  test('저장 방식별로 원본을 읽을 수 있는지 알린다(본문은 열지 않는다)', () => {
    const got = Object.fromEntries(getProxyRequestsBySession(db, 's').map((r) => [r.id, r.payload_readable]));
    expect(got).toEqual({
      legacy: true, cas: true, 'cas-empty': false, 'arch-ok': true, 'arch-gone': false, 'arch-noidx': false, nobody: false,
    });
  });
  test('본문 컬럼(payload·manifest)은 응답에 싣지 않는다', () => {
    const r = getProxyRequestsBySession(db, 's')[0] as unknown as Record<string, unknown>;
    expect('payload' in r).toBe(false);
    expect('payload_manifest' in r).toBe(false);
  });
});
