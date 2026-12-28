/**
 * archive-proxy-bodies — proxy 요청의 **본문 조각만** Archive 로 옮긴다 (ADR A7 대체, 2026-12-08).
 *
 * 왜 행이 아니라 본문만:
 *   proxy_requests 행(모델·토큰·세션·시각 등 메타, 30일치 ~20MB)은 세션 요약·서브에이전트 통계·컨텍스트
 *   포화·턴 조회가 모두 읽는다. 행을 옮기면 그 조회를 전부 Hot+Archive 병합으로 바꿔야 한다. 공간을 차지하는
 *   것은 본문 조각(artifacts)이므로 본문만 옮기고 행은 Hot 에 남긴다 — 기존 조회는 그대로 동작하고, 원문을
 *   다시 열 때(reconstructProxyPayloadText)만 Archive 를 읽는다.
 *
 * 조각 공유(ADR A7 이 막혔던 이유) 해결:
 *   같은 조각을 여러 요청이 공유한다. 옮기는 요청이 쓰는 조각을 **그 날짜 Archive 파일 안에 복사**해 두고(파일이
 *   스스로 완결), DB 쪽 참조 수만 줄인다. 아무도 안 쓰게 된 조각만 DB 에서 지워지고, Hot 요청이 아직 쓰는 조각은
 *   남는다. 같은 파일 안에서는 조각을 한 번만 적는다.
 *
 * 저장 형태 — UTC 날짜별 **SQLite 파일** `<YYYY-MM-DD>.proxy_bodies.db`:
 *   chunks(id PK, bytes, algo)   조각을 메인 DB 저장 형태 그대로(zstd, 암호화 시 aes 암호문 — 파일에 평문 없음)
 *   requests(id PK, manifest)    요청 → 조각 순서
 *   JSONL+zstd 통파일은 요청 하나를 열 때 파일 전체를 풀어야 해서 바쁜 날 ~130ms·메모리 수백 MB 였다
 *   (일 단위 24.7MB / 시간 단위 44.9MB, 2026-12-07 실측). SQLite 는 조각 id 로 바로 찾으므로 여는 비용이
 *   요청 크기에만 비례한다.
 * 상태: proxy_requests.payload_manifest_algo = 'archive/v1' (manifest 문자열은 유지 — 파일 안 조각 id 순서)
 * 위치: archive_index(src_table='proxy_bodies', row_id=proxy id) — 보존 기간 GC 는 기존 deleteExpiredArchive 가
 *   날짜 파일 단위로 지운다(store.remove).
 *
 * 호출자: server runtime/maintenance.ts (일일 정리, SPYGLASS_ARCHIVE_DAYS 경계)
 */

import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { decodeBlob } from '../payload-codec';
import { readIndexes } from '../queries/session/read-ahead';
import { firstStepSize, nextStepSize } from '../runtime/lock-step';
import type { FileArchiveStore } from './archive-store';
import { insertArchiveIndexRows, type ArchiveIndexRow } from './archive-index';

/** Archive 로 옮긴 proxy 행의 manifest 형식. */
export const MANIFEST_ARCHIVED = 'archive/v1';
/** archive_index.src_table 값. */
export const PROXY_BODIES_TABLE = 'proxy_bodies';

export interface ProxyBodyArchiveResult {
  /** 본문을 옮긴 proxy 요청 수 */
  requests: number;
  /** 파일에 새로 적은 조각 수(같은 날 파일에 이미 있던 조각 제외) */
  chunksWritten: number;
  /** 참조가 0 이 되어 DB 에서 지운 조각 수 */
  chunksFreed: number;
}

/** Archive 폴더 — 쓰기·읽기 모두 FileArchiveStore 와 같은 폴더를 쓴다(보존 기간 GC 가 store.remove 로 지움). */
type ArchiveDir = Pick<FileArchiveStore, 'dir'>;

interface Row { id: string; timestamp: number; session_id: string | null; payload_manifest: string }

/** 파일 단위 = UTC 하루 — retention 경계(UTC 일)와 걸치지 않아 deleteExpiredArchive 가 파일째 지울 수 있다. */
function fileFor(ts: number): string {
  return `${new Date(ts).toISOString().slice(0, 10)}.${PROXY_BODIES_TABLE}.db`;
}

function ids(manifest: string): number[] {
  return manifest.split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
}

/** 한 트랜잭션에서 옮기는 요청 수의 상한. */
const BATCH_MAX = 200;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS chunks (id INTEGER PRIMARY KEY, bytes BLOB NOT NULL, algo TEXT);
  CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, manifest TEXT NOT NULL);`;

/**
 * `beforeTs` 이전 proxy 요청의 본문 조각을 Archive 로 옮긴다. 멱등 — 이미 옮긴 행은 대상이 아니다.
 * Archive 파일 쓰기가 먼저 끝나야 메인 DB 를 바꾼다 — 실패하면 throw 해 조각은 그대로 Hot 에 남는다.
 * (파일만 쓰이고 메인 DB 트랜잭션이 실패해도 다음 실행이 같은 행을 다시 쓴다 — INSERT OR IGNORE/REPLACE.)
 */
export function archiveProxyBodies(
  db: Database,
  opts: { beforeTs: number; store: ArchiveDir },
): ProxyBodyArchiveResult {
  let batchSize = firstStepSize(BATCH_MAX);
  const result: ProxyBodyArchiveResult = { requests: 0, chunksWritten: 0, chunksFreed: 0 };
  const pick = db.query(`
    SELECT id, timestamp, session_id, payload_manifest FROM proxy_requests
     WHERE payload_manifest_algo = 'chunks/v2' AND payload_manifest IS NOT NULL AND timestamp < ?
     ORDER BY timestamp, id LIMIT ?`);
  const loadChunk = db.query('SELECT stored_bytes, algo FROM artifacts WHERE id = ?');
  const findRow = db.query('SELECT payload_manifest_algo FROM proxy_requests WHERE id = ?');
  const findIndexed = db.query('SELECT archive_file FROM archive_index WHERE src_table = ? AND row_id = ?');
  mkdirSync(opts.store.dir, { recursive: true });

  for (;;) {
    const rows = pick.all(opts.beforeTs, batchSize) as Row[];
    if (rows.length === 0) break;

    // 1) Archive 파일 쓰기(날짜별) — 메인 DB 트랜잭션 밖.
    const byFile = new Map<string, Row[]>();
    for (const r of rows) {
      const f = fileFor(r.timestamp);
      const g = byFile.get(f);
      if (g) g.push(r); else byFile.set(f, [r]);
    }
    for (const [file, group] of byFile) {
      closeReader(opts.store.dir, file); // 쓰는 동안 열린 읽기 핸들은 닫는다
      const adb = new Database(join(opts.store.dir, file), { create: true });
      try {
        adb.exec(SCHEMA);
        const has = adb.query('SELECT 1 FROM chunks WHERE id = ?');
        const putChunk = adb.query('INSERT OR IGNORE INTO chunks (id, bytes, algo) VALUES (?, ?, ?)');
        const putReq = adb.query('INSERT OR REPLACE INTO requests (id, manifest) VALUES (?, ?)');
        adb.transaction(() => {
          for (const r of group) {
            for (const id of ids(r.payload_manifest)) {
              if (has.get(id)) continue;
              const c = loadChunk.get(id) as { stored_bytes: Uint8Array; algo: string | null } | null;
              if (!c) throw new Error(`archiveProxyBodies: artifact ${id} missing for proxy ${r.id}`);
              putChunk.run(id, c.stored_bytes, c.algo);
              result.chunksWritten++;
            }
            putReq.run(r.id, r.payload_manifest);
          }
        })();
      } finally {
        adb.close();
      }
    }

    // 2) 인덱스 + 상태 전환 + 참조 차감 + 고아 조각 삭제(원자 트랜잭션).
    //    고칠 자리는 잠금 밖에서 미리 읽는다(조각 본문은 위에서 읽었다).
    const refs = new Map<number, number>();
    for (const r of rows) {
      for (const id of ids(r.payload_manifest)) refs.set(id, (refs.get(id) ?? 0) + 1);
      findRow.get(r.id);
      findIndexed.get(PROXY_BODIES_TABLE, r.id);
    }
    readIndexes(db, 'artifacts', 'id IN (SELECT value FROM json_each(?1))', JSON.stringify([...refs.keys()]));
    const started = performance.now();
    db.transaction(() => {
      const index: ArchiveIndexRow[] = [];
      for (const r of rows) {
        index.push({ src_table: PROXY_BODIES_TABLE, row_id: r.id, session_id: r.session_id, timestamp: r.timestamp, type: null, archive_file: fileFor(r.timestamp) });
      }
      insertArchiveIndexRows(db, index);
      const mark = db.query(`UPDATE proxy_requests SET payload_manifest_algo = '${MANIFEST_ARCHIVED}' WHERE id = ?`);
      for (const r of rows) mark.run(r.id);
      const dec = db.query('UPDATE artifacts SET ref_count = ref_count - ? WHERE id = ?');
      for (const [id, n] of refs) dec.run(n, id);
      const freed = db.run(
        `DELETE FROM artifacts WHERE ref_count <= 0 AND id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify([...refs.keys()])],
      );
      result.chunksFreed += Number(freed.changes ?? 0);
    })();
    batchSize = nextStepSize(batchSize, performance.now() - started, BATCH_MAX);
    result.requests += rows.length;
  }
  return result;
}

// =============================================================================
// 읽기 — 옮긴 요청의 조각을 날짜별 Archive DB 에서 복원
// =============================================================================

/**
 * 읽기 전용 핸들 캐시(경로별, 최대 READER_MAX 개 LRU). 파일을 통째로 풀지 않으므로 메모리는 SQLite 페이지
 * 캐시 정도다. 파일이 지워졌으면(보존 기간 GC) 핸들을 닫고 다시 찾는다.
 */
const READER_MAX = 8;
const readers = new Map<string, Database>();

function closeReader(dir: string, file: string): void {
  const p = join(dir, file);
  const h = readers.get(p);
  if (h) { h.close(); readers.delete(p); }
}

function openReader(dir: string, file: string): Database | null {
  const p = join(dir, file);
  const hit = readers.get(p);
  if (hit && existsSync(p)) {
    readers.delete(p); readers.set(p, hit); // LRU 갱신
    return hit;
  }
  if (hit) { hit.close(); readers.delete(p); }
  if (!existsSync(p)) return null;
  const h = new Database(p, { readonly: true });
  readers.set(p, h);
  while (readers.size > READER_MAX) {
    const [k, old] = readers.entries().next().value as [string, Database];
    old.close(); readers.delete(k);
  }
  return h;
}

/**
 * 옮긴 proxy 요청의 조각 원문(평문 바이트)을 순서대로 돌려준다. 파일·인덱스가 없으면 throw.
 */
export function loadArchivedProxyChunks(db: Database, store: ArchiveDir, proxyId: string, key: Buffer | null): Uint8Array[] {
  const idx = db.query(`SELECT archive_file FROM archive_index WHERE src_table = ? AND row_id = ?`)
    .get(PROXY_BODIES_TABLE, proxyId) as { archive_file: string } | null;
  if (!idx) throw new Error(`archived proxy body index missing for ${proxyId}`);
  const adb = openReader(store.dir, idx.archive_file);
  if (!adb) throw new Error(`archive file missing: ${idx.archive_file}`);
  const req = adb.query('SELECT manifest FROM requests WHERE id = ?').get(proxyId) as { manifest: string } | null;
  if (!req) throw new Error(`archived proxy body missing in ${idx.archive_file} for ${proxyId}`);
  const getChunk = adb.query('SELECT bytes, algo FROM chunks WHERE id = ?');
  return ids(req.manifest).map((id) => {
    const c = getChunk.get(id) as { bytes: Uint8Array; algo: string | null } | null;
    if (!c) throw new Error(`archived chunk ${id} missing in ${idx.archive_file}`);
    const raw = decodeBlob(c.bytes, c.algo, key);
    if (raw == null) throw new Error(`archived chunk ${id} decode failed`);
    return raw;
  });
}
