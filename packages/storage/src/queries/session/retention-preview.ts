/**
 * retention-preview.ts — 오래된 기록 정리 미리보기 (5.1 B1, F32)
 *
 * 책임: 기준 시각(cutoff)으로 deleteOldData 를 돌리면 무엇이 지워지는지 **지우지 않고** 센다.
 *  - 지울 세션 수: deleteOldData 4단계와 같은 조건(cutoff 전에 시작, cutoff 뒤 자식 없음, 살아 있는 보관 색인 없음).
 *    보관 GC(3b)가 세션 판정보다 먼저 돌므로, 완전 만료된 보관 파일의 색인은 세션을 붙잡지 않는다.
 *  - 남는 세션 수: cutoff 전에 시작했지만 cutoff 뒤에도 기록이 있어 남는 세션(진행 중·이어 한 세션).
 *  - 줄어들 바이트(추정): 지울 행의 열 바이트 합(octet_length) + 참조가 0 이 될 CAS 조각 크기. 같은 식으로 센 전체 행 바이트
 *    (retentionTotalRowBytes)도 따로 센다 — 호출처가 비율로 DB 가 쓰는 페이지(색인·페이지 여분 포함)에 곱한다(server cleanup-ops).
 *    octet_length 는 레코드 머리의 길이만 읽어 큰 값을 펼치지 않는다(운영 사본 전체 0.48초, length 는 글자를 세느라 4.8초이고
 *    한글 TEXT 는 바이트보다 작게 셌다). dbstat 은 9초가 걸려 쓰지 않는다.
 *  - 지울 보관 파일 목록: 크기는 파일 시스템을 보는 서버가 더한다.
 *
 * 호출자: server runtime/manual-cleanup.ts(미리보기 API). 같은 결과를 실제 삭제와 맞추는 계약 테스트:
 *   storage __tests__/retention-preview.test.ts
 */
import type { Database } from 'bun:sqlite';
import { proxyArtifactRefsSql } from './retention';

export interface RetentionPreview {
  cutoff: number;
  sessions: number;
  kept_sessions: number;
  /** 지울 기록(Hot 행과 보관 색인) 중 가장 오래된 시각. 지울 것이 없으면 null. */
  oldest_at: number | null;
  rows: { requests: number; proxy_requests: number; claude_events: number };
  /** 지울 행의 열 바이트 합 + 0 이 될 조각(페이지 여분·색인 제외). */
  estimated_bytes: number;
  /** 지워질 압축 보관 파일 이름(완전 만료 — 파일 안 모든 행이 cutoff 전). */
  expired_archive_files: string[];
}

/** 표의 모든 열 길이 합 SQL 식(별칭 a). 열 목록은 표마다 한 번 읽어 둔다. */
function rowBytesExpr(db: Database, table: string, alias: string): string {
  const cols = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return cols.map((c) => `COALESCE(OCTET_LENGTH(${alias}."${c.name}"), 0)`).join(' + ') || '0';
}

function scalar(db: Database, sql: string, ...params: number[]): number {
  const row = db.query(sql).get(...params) as { v: number | null } | null;
  return Number(row?.v ?? 0);
}

export function previewRetention(db: Database, cutoff: number): RetentionPreview {
  const sessions = scalar(db, `
    SELECT COUNT(*) AS v FROM sessions s
     WHERE s.started_at < ?1
       AND NOT EXISTS (SELECT 1 FROM requests r       WHERE r.session_id = s.id AND r.timestamp >= ?1)
       AND NOT EXISTS (SELECT 1 FROM claude_events e  WHERE e.session_id = s.id AND e.timestamp >= ?1)
       AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = s.id AND p.timestamp >= ?1)
       AND NOT EXISTS (SELECT 1 FROM archive_index a  WHERE a.session_id = s.id
                         AND a.archive_file IN (SELECT archive_file FROM archive_index WHERE timestamp >= ?1))`, cutoff);
  const startedBefore = scalar(db, 'SELECT COUNT(*) AS v FROM sessions WHERE started_at < ?', cutoff);

  const requests = scalar(db, 'SELECT COUNT(*) AS v FROM requests WHERE timestamp < ?', cutoff);
  const proxy = scalar(db, 'SELECT COUNT(*) AS v FROM proxy_requests WHERE timestamp < ?', cutoff);
  const events = scalar(db, 'SELECT COUNT(*) AS v FROM claude_events WHERE timestamp < ?', cutoff);
  const oldest = db.query(`
    SELECT MIN(t) AS v FROM (
      SELECT MIN(timestamp) AS t FROM requests WHERE timestamp < ?1
      UNION ALL SELECT MIN(timestamp) FROM proxy_requests WHERE timestamp < ?1
      UNION ALL SELECT MIN(timestamp) FROM claude_events WHERE timestamp < ?1
      UNION ALL SELECT MIN(timestamp) FROM archive_index WHERE timestamp < ?1)`).get(cutoff) as { v: number | null };

  const bytes =
    scalar(db, `SELECT SUM(${rowBytesExpr(db, 'requests', 'r')}) AS v FROM requests r WHERE r.timestamp < ?`, cutoff) +
    scalar(db, `SELECT SUM(${rowBytesExpr(db, 'request_payloads', 'q')}) AS v
                  FROM request_payloads q JOIN requests r ON r.id = q.request_id WHERE r.timestamp < ?`, cutoff) +
    scalar(db, `SELECT SUM(${rowBytesExpr(db, 'proxy_requests', 'p')}) AS v FROM proxy_requests p WHERE p.timestamp < ?`, cutoff) +
    scalar(db, `SELECT SUM(${rowBytesExpr(db, 'claude_events', 'e')}) AS v FROM claude_events e WHERE e.timestamp < ?`, cutoff) +
    // 지울 요청만 참조하던 조각 — 차감 뒤 ref_count 가 0 이하가 되는 것(deleteOldData 2b 가 지운다).
    scalar(db, `SELECT SUM(${rowBytesExpr(db, 'artifacts', 'a')}) AS v
                  FROM artifacts a JOIN (${proxyArtifactRefsSql('p.timestamp < ?')}) g ON g.id = a.id
                 WHERE a.ref_count - g.n <= 0`, cutoff, cutoff);

  const files = (db.query(
    `SELECT DISTINCT archive_file FROM archive_index
      WHERE timestamp < ?1 AND archive_file NOT IN (SELECT archive_file FROM archive_index WHERE timestamp >= ?1)
      ORDER BY archive_file`,
  ).all(cutoff) as { archive_file: string }[]).map((r) => r.archive_file);

  return {
    cutoff,
    sessions,
    kept_sessions: Math.max(0, startedBefore - sessions),
    oldest_at: oldest?.v ?? null,
    rows: { requests, proxy_requests: proxy, claude_events: events },
    estimated_bytes: bytes,
    expired_archive_files: files,
  };
}

/** 정리 대상 표들의 전체 행 바이트(previewRetention 의 estimated_bytes 와 같은 식) — 지울 몫을 쓰는 페이지 비율로 바꿀 때 분모. */
export function retentionTotalRowBytes(db: Database): number {
  return (
    scalar(db, `SELECT SUM(${rowBytesExpr(db, 'requests', 'r')}) AS v FROM requests r`) +
    scalar(db, `SELECT SUM(${rowBytesExpr(db, 'request_payloads', 'q')}) AS v FROM request_payloads q`) +
    scalar(db, `SELECT SUM(${rowBytesExpr(db, 'proxy_requests', 'p')}) AS v FROM proxy_requests p`) +
    scalar(db, `SELECT SUM(${rowBytesExpr(db, 'claude_events', 'e')}) AS v FROM claude_events e`) +
    scalar(db, `SELECT SUM(${rowBytesExpr(db, 'artifacts', 'a')}) AS v FROM artifacts a`)
  );
}
