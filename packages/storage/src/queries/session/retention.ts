/**
 * 멀티테이블 retention(일일 유지보수) 쿼리.
 *
 * 변경 이유: GC 대상 테이블 추가/제거, 부모-자식 삭제 순서 변경, 잔존 자식 보존
 * 정책 변경 시 수정. write.ts(단건/단일테이블 라이프사이클)와는 변경 이유가 다름.
 */

import type { Database } from 'bun:sqlite';
import { rebuildStatsHourly } from '../stats/build-aggregate';
import { runVacuumMaintenance } from '../../runtime/vacuum';
import { deleteExpiredArchive, FileArchiveStore, getArchiveDir, type ArchiveStore } from '../../archive';
import { getSummaryRetentionDays } from '../../runtime/retention';
import { settleToolHours } from '../request/tool-hours';
import { forgetCallsBefore } from '../usage/api-calls';
import { forgetHookToolsBefore } from '../hook-tools/hook-runs';
import { releaseArtifactRefs } from '../../artifacts/release-refs';
import { readAhead } from './read-ahead';

/**
 * 보관 기간이 지난 데이터 전체 삭제 (일일 유지보수용)
 *
 * 삭제 순서 (자식 → 부모):
 *  0b. api_calls     — 원본보다 먼저. 경계를 올려 두어야 원본을 지우는 트리거가 남길 시간 합계를 다시 세지 않는다(Migration 094).
 *  1. requests       — timestamp 기준 직접 삭제 (FK CASCADE에 의존하지 않음으로써
 *                      세션이 오늘 이후 활동 중이더라도 과거 requests를 정리)
 *  1b. proxy CAS     — 삭제 대상 proxy_requests 의 manifest·system_reminder_ref 참조 수만큼 artifact
 *                      ref_count 차감. proxy_requests DELETE보다 선행(삭제 대상 행을 읽어야 함).
 *  2. proxy_requests — timestamp 기준 (sessions FK 없음)
 *  2b. artifacts     — 참조가 0이 된 고아 청크만 삭제 (system_prompts GC와 대칭).
 *  3. claude_events  — timestamp 기준 (sessions FK 없음). doc_loads 도 같은 경계로
 *  3b. Warm Archive  — 완전 만료된 보관 파일·색인·archive_stats_* 삭제(ADR A1). 세션 판정 전에 해야
 *                      만료 색인이 세션을 하루 더 붙잡지 않는다. 이주 비활성이면 no-op.
 *  4. sessions       — started_at 기준, 단 오늘 이후 자식이 남아있는 세션은 보존
 *                      (requests/claude_events/proxy_requests 모두 소진된 세션만 삭제)
 *  5. system_prompts — last_seen_at 기준, 살아있는 proxy_requests가 참조하지 않는 행만
 *  6. stats_hourly  — requests 대량 DELETE로 인한 stats 오염을 보정 (ADR-004).
 *                      AFTER DELETE 트리거를 두지 않는 대신, retention 직후 영향 받은
 *                      hour 버킷 범위만 재집계한다.
 *  8. 허브 요약 테이블 — 원본 cutoff 가 아니라 요약 보존 기간(기본 365일)으로 따로 자른다
 *                      (pruneSummaryTables). 원본이 지워져도 요약은 남는 것이 목적이다.
 *
 * @returns 삭제된 sessions 행 수
 */
export interface DeleteOldDataOptions {
  /**
   * stats_hourly 재집계 범위.
   *  - 'from-cutoff'(기본, 일일 정리): 경계 시간부터 지금까지 다시 집계한다.
   *  - 'boundary'(수동 정리): 경계 한 시간만. 경계 뒤 버킷의 행은 지워지지 않아 트리거 값이 그대로 맞다.
   *    지금까지 다시 집계하면 30일 DB 에서 0.5초 메인 스레드를 막는다(운영 사본 실측 525ms).
   */
  statsRebuild?: 'from-cutoff' | 'boundary';
  /**
   * 만료 보관 파일을 지울 곳. 기본은 DB 옆 archive 폴더. 수동 정리는 트랜잭션 안에서 부르므로 파일 삭제를 모아 두었다가
   * 커밋 뒤에 지운다(롤백되면 색인은 돌아오는데 파일만 사라지는 일을 막는다).
   */
  archiveStore?: ArchiveStore;
}

/** 기준 시각 앞의 원본 행(요청·프록시·이벤트·문서 해시)과 아무도 쓰지 않게 된 조각을 지운다. */
function deleteRowsBefore(db: Database, beforeTimestamp: number): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const run = (sql: string, ...params: unknown[]) => (db as any).run(sql, ...params);

  // 0. request_payloads: requests off-row payload(Migration 061). timestamp 컬럼이 없으므로
  //    삭제 대상 requests 의 id 기준으로 먼저 정리한다(FK ON DELETE CASCADE 는 PRAGMA foreign_keys
  //    ON 일 때만 강제되므로 명시 DELETE 로 SSoT 보장). requests DELETE 보다 선행해야 id 참조가 유효.
  run('DELETE FROM request_payloads WHERE request_id IN (SELECT id FROM requests WHERE timestamp < ?)', beforeTimestamp);

  // 0a. 도구 시간 합계(tool_runs_by_hour, Migration 096): 곧 셀 수 없게 될 시간을 마저 센다. 합계는 요약이라 남긴다(8).
  settleToolHours(db, beforeTimestamp);

  // 0b. 모델 호출 표: 원본과 같은 기간만 둔다. 시간 합계(usage_by_session_hour)는 요약이라 남긴다(8).
  forgetCallsBefore(db, beforeTimestamp);

  // 1. requests: timestamp 기준 직접 삭제
  run('DELETE FROM requests WHERE timestamp < ?', beforeTimestamp);
  //    찾기용 표(Migration 098)는 트리거가 함께 지운다. 보관 파일로 옮긴 행의 글만 남아 있어 여기서 지운다.
  run('DELETE FROM find_texts WHERE at < ?', beforeTimestamp);
  run('DELETE FROM code_edits WHERE at < ?', beforeTimestamp);
  //    치운 표시(Migration 099)는 그때까지의 기록에만 듣는다 — 그 기록이 없어지면 쓸 데가 없다. 「이건 아님」과 「다듬기」에서 제외한 것은 앞으로에도 듣는다.
  run("DELETE FROM put_away WHERE at < ? AND kind NOT IN ('repeat', 'wall', 'trim')", beforeTimestamp);

  //    「또」(Migration 101)는 수와 날만 남긴다. 원본이 모두 지워진 묶음의 글을 비운다.
  run('UPDATE again_groups SET text = NULL, text_algo = NULL, sample = NULL, sample_algo = NULL WHERE last_at < ? AND (text IS NOT NULL OR sample IS NOT NULL)', beforeTimestamp);

  //    훅의 시간과 대화마다의 도구(Migration 104)는 30일만 보인다.
  forgetHookToolsBefore(db, beforeTimestamp);

  // 1b. proxy CAS: 삭제 대상 proxy_requests 가 참조하던 artifact 의 ref_count 차감 — proxy_requests DELETE 보다 선행.
  releaseProxyArtifacts(db, 'p.timestamp < ?', [beforeTimestamp]);

  // 2. proxy_requests: timestamp 기준
  run('DELETE FROM proxy_requests WHERE timestamp < ?', beforeTimestamp);

  // 2b. artifacts: 아무 요청도 참조하지 않게 된(ref_count<=0) 고아 청크 회수.
  //     실제 디스크 페이지 반환은 runVacuumMaintenance(runRetentionCycle)가 담당.
  run('DELETE FROM artifacts WHERE ref_count <= 0');

  // 3. claude_events: timestamp 기준
  run('DELETE FROM claude_events WHERE timestamp < ?', beforeTimestamp);
  //    그 이벤트·도구 호출이 실은 문서의 해시(Migration 090)도 같은 기간만 둔다.
  run('DELETE FROM doc_loads WHERE loaded_at < ?', beforeTimestamp);
}

/**
 * 기준 시각 앞의 가장 오래된 행을 rows 개 남짓 지운다. 그만큼 남아 있지 않으면 지우지 않고 null — 나머지와 세션·통계는
 * deleteOldData 가 한 번에 정리한다. 하루치를 나눠 지워 쓰기 잠금을 짧게 잡으려는 것이다(server cleanup-ops.ts removeInSteps).
 *
 * @returns 쓰기 잠금을 쥔 시간(ms)
 */
export function deleteOldestRows(db: Database, beforeTimestamp: number, rows: number): number | null {
  const oldest = ['requests', 'proxy_requests', 'claude_events']
    .map((t) => `SELECT * FROM (SELECT timestamp AS t FROM ${t} WHERE timestamp < ?1 ORDER BY timestamp LIMIT ?2)`).join(' UNION ALL ');
  const last = db.query(`SELECT t FROM (${oldest}) ORDER BY t LIMIT 1 OFFSET ?2 - 1`).get(beforeTimestamp, rows) as { t: number } | null;
  if (!last) return null;
  readRowsBefore(db, last.t + 1);
  const started = performance.now();
  db.transaction(() => deleteRowsBefore(db, last.t + 1)).immediate();
  return performance.now() - started;
}

/** 곧 지울 행을 잠금 밖에서 미리 읽는다(read-ahead.ts) — 지우는 트랜잭션을 열기 전에 부른다. */
export function readRowsBefore(db: Database, beforeTimestamp: number): void {
  readAhead(db, beforeTimestamp, proxyArtifactRefsSql('p.timestamp < ?1'));
}

export function deleteOldData(db: Database, beforeTimestamp: number, options: DeleteOldDataOptions = {}): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const run = (sql: string, ...params: unknown[]) => (db as any).run(sql, ...params);

  deleteRowsBefore(db, beforeTimestamp);

  // 3b. Warm Archive GC (ADR A1): 이주된 데이터도 retention 경계 도달 시 Hot과 동일하게 삭제.
  //    세션 삭제(4)보다 먼저 한다 — 완전 만료된 보관 파일의 색인이 남아 있으면 그 세션이 이번 회차에 안 지워지고
  //    다음 날에야 지워졌다(수동 정리 미리보기의 '지울 세션 n개' 와 실제 삭제 수가 어긋남, 5.1 B1).
  //    만료 파일만 지우므로 살아 있는 보관 자식(>= cutoff 행이 있는 파일)은 그대로 세션을 지킨다.
  //    archive 본문 파일 + archive_index + archive_stats_* 버킷. 이주 비활성이면 전부 no-op.
  //    파일 경로는 db.filename에서 도출(getArchiveDir) — 이주(maintenance)와 동일 디렉토리.
  deleteExpiredArchive(db, beforeTimestamp, options.archiveStore ?? new FileArchiveStore(getArchiveDir(db)));

  // 4. sessions: started_at < cutoff 이고 살아있는 자식이 없는 것만 삭제
  //    - requests/claude_events/proxy_requests 에서 해당 session_id가 없는 세션만
  //    - archive_index: 자식(requests/claude_events)이 Warm Archive로 이주된 경우 Hot에는 없지만
  //      archive에 생존하므로(7~30일 구간), 그 세션 메타를 지우면 archive 자식이 고아가 되고
  //      getRequestsBySession(병합) 결과와 세션 메타가 불일치한다. archive 자식이 모두 GC(step7)로
  //      사라진 다음 사이클에서 비로소 세션이 삭제된다. sessions 자체는 이주하지 않음(저소용량 →
  //      Hot 유지가 정공법, ADR A7 사이드). (이주 비활성이면 archive_index 비어 무영향.)
  //    후보 세션마다 색인으로 찾는다 — 표를 통째로 훑으면 파일 캐시가 빈 때 잠금을 0.8초 잡았다(3.1GB 사본).
  const { changes } = run(
    `DELETE FROM sessions
     WHERE started_at < ?
       AND NOT EXISTS (SELECT 1 FROM requests r       WHERE r.session_id = sessions.id)
       AND NOT EXISTS (SELECT 1 FROM claude_events e  WHERE e.session_id = sessions.id)
       AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = sessions.id)
       AND id NOT IN (SELECT session_id FROM archive_index WHERE session_id IS NOT NULL)`,
    beforeTimestamp
  );

  // 5. system_prompts: last_seen_at < cutoff + 살아있는 proxy_requests 미참조 행만
  run(
    `DELETE FROM system_prompts
     WHERE last_seen_at < ?
       AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.system_hash = system_prompts.hash)`,
    beforeTimestamp
  );

  // 6. stats_hourly: cutoff 이전의 hour 버킷을 모두 삭제. 트리거가 없으므로 retention
  //    이후 stats가 실제 requests와 어긋날 수 있고, 이를 즉시 보정한다 (ADR-004).
  const cutoffHourTs = Math.floor(beforeTimestamp / 1000 / 3600) * 3600;
  run('DELETE FROM stats_hourly WHERE hour_ts < ?', cutoffHourTs);
  // 경계 hour 버킷(요청 일부 삭제·일부 잔존)은 잔여 행을 다시 집계해 정확도를 맞춘다.
  rebuildStatsHourly(db, {
    sinceTs: cutoffHourTs,
    untilTs: options.statsRebuild === 'boundary' ? cutoffHourTs + 3600 : undefined,
    truncate: true,
  });

  // 8. 허브 요약 테이블 — 자체 보존 기간(기본 365일).
  pruneSummaryTables(db, Date.now());

  return changes;
}

/**
 * 지울 proxy_requests 가 참조하던 artifact 의 ref_count 를 참조 개수만큼 정확히 차감하고, 0 이 되는 조각은 지운다(deleteOldData 1b).
 * 참조는 두 곳 — payload_manifest(조각 id 목록, Migration 074)와 system_reminder_ref(Migration 075).
 * 공유 조각(살아있는 다른 요청도 참조)은 이 차감으로도 ref_count>0 을 유지해 보존된다.
 * 반드시 그 행들을 지우기 **전에** 부른다(지울 행을 읽어야 한다).
 *
 * @param where 지울 행을 고르는 조건(proxy_requests 별칭 p). 두 번 쓰이므로 params 도 두 번 묶는다.
 */
function releaseProxyArtifacts(db: Database, where: string, params: unknown[]): void {
  const refs = db.query(proxyArtifactRefsSql(where)).values(...([...params, ...params] as never[])) as Array<[number, number]>;
  releaseArtifactRefs(db, refs);
}

/**
 * 조건에 맞는 proxy_requests 가 참조하는 artifact id 와 참조 수(id, n). 차감(releaseProxyArtifacts)과
 * 정리 미리보기(retention-preview.ts — 0 이 될 조각의 크기)가 같은 식을 쓴다.
 */
export function proxyArtifactRefsSql(where: string): string {
  return `SELECT id, SUM(n) AS n FROM (
           SELECT CAST(j.value AS INTEGER) AS id, COUNT(*) AS n
             FROM proxy_requests p, json_each('[' || p.payload_manifest || ']') j
            WHERE ${where} AND p.payload_manifest IS NOT NULL
              -- 본문을 Archive 로 옮긴 행('archive/v1')은 옮길 때 이미 차감했다 — 다시 빼면 Hot 이 쓰는 공유 조각까지 지운다.
              AND p.payload_manifest_algo = 'chunks/v2'
            GROUP BY 1
           UNION ALL
           SELECT p.system_reminder_ref AS id, COUNT(*) AS n
             FROM proxy_requests p
            WHERE ${where} AND p.system_reminder_ref IS NOT NULL
            GROUP BY 1
         ) GROUP BY id`;
}

/** 요약 보존 기간을 따르고 hour_ts(초)로 자르는 테이블. */
const SUMMARY_TABLES = ['stats_meta_usage_hourly', 'turn_hit_summary', 'miss_judgments'] as const; // turn_hit_summary: Migration 080(E4), miss_judgments: Migration 083(HR3a 판정)

/**
 * 허브 요약 테이블에서 보존 기간이 지난 hour 버킷을 지운다. 없는 테이블은 건너뛴다.
 * @returns 테이블별 삭제 행 수
 */
export function pruneSummaryTables(db: Database, nowMs: number, days = getSummaryRetentionDays()): Record<string, number> {
  const cutoffHourTs = Math.floor((nowMs - days * 86_400_000) / 1000 / 3600) * 3600;
  const out: Record<string, number> = {};
  for (const t of SUMMARY_TABLES) {
    const exists = db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
    if (!exists) continue;
    out[t] = Number(db.run(`DELETE FROM ${t} WHERE hour_ts < ?`, [cutoffHourTs]).changes ?? 0);
  }
  // 이 두 표의 시각은 ms 다.
  for (const t of ['usage_by_session_hour', 'tool_runs_by_hour']) {
    out[t] = Number(db.run(`DELETE FROM ${t} WHERE hour < ?`, [cutoffHourTs * 1000]).changes ?? 0);
  }
  out.forked_skill_calls = Number(db.run('DELETE FROM forked_skill_calls WHERE called_at < ?', [cutoffHourTs * 1000]).changes ?? 0);
  out.trim_seen = Number(db.run("DELETE FROM trim_seen WHERE seen_day < date(?, 'unixepoch', 'localtime') AND COALESCE(gone_at, 0) < ?", [cutoffHourTs, cutoffHourTs * 1000]).changes ?? 0);
  return out;
}

/**
 * 보존 기간 초과 데이터 삭제 + VACUUM — 일일 정리의 단일 사이클 SSoT.
 *
 * delete → vacuum 은 한 묶음으로 수행해야 디스크가 실제로 회수된다.
 * 이 사이클의 동작을 변경할 때(쿼리 추가, vacuum 전략 변경 등) 이 파일만 수정하면 된다.
 *
 * VACUUM 전략 자체는 `runtime/vacuum.ts`가 SSoT다(incremental vs full, disk 가드).
 * (과거 버그: 여기서 `PRAGMA VACUUM`을 호출했는데 이는 존재하지 않는 pragma라 silent no-op
 *  였고, 그래서 삭제분이 freelist에 무한 누적됐다. 반드시 vacuum.ts 경유로만 회수한다.)
 *
 * @param dbPath full VACUUM의 임시 공간 disk 가드에 필요(생략 시 기본 경로).
 * @returns 삭제된 sessions 행 수
 */
export function runRetentionCycle(
  db: Database,
  beforeTimestamp: number,
  dbPath: string = `${process.env.HOME || process.env.USERPROFILE}/.spyglass/spyglass.db`,
): number {
  const deleted = deleteOldData(db, beforeTimestamp);
  runVacuumMaintenance(db, dbPath);
  return deleted;
}
