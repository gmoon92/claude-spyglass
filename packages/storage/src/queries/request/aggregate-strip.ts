/**
 * Request Command Center Strip 통계 — P95 duration + 오류율 합성.
 *
 * @description
 *   srp-redesign Phase 10: aggregate.ts(453줄)를 UI 도메인별로 분해.
 *   이 파일의 변경 이유: "Command Center Strip 노출 지표 변경".
 *
 *   타입: StripStats
 *   함수: getStripStats
 *
 *   오류율은 실제 도구 실패(PostToolUseFailure) 기준 — tool-failure.ts 참조.
 *
 *   비용(cost_usd / cache_savings_usd)은 정확한 가격 플랜을 알 수 없는 추정치라 제거됨.
 *   P95 계산은 aggregate-latency.ts의 computeP95 헬퍼를 재사용해 중복 제거.
 */

import type { Database } from 'bun:sqlite';
import { computeP95, doneToolSource } from './aggregate-latency';
import { loadArchivedRequestRows } from './read';
import { readFailureCounts } from './tool-hours';
import { inScope, scopeSql, type ProjectScope } from '../project-scope';

/** Command Center Strip 통계 */
export interface StripStats {
  p95_duration_ms: number;
  error_rate: number;
}

/**
 * Command Center Strip 지표 집계 (P95 duration / 오류율)
 *
 * 두 쿼리(p95 duration, error rate) 모두 동일한 timestamp 범위 조건을 적용한다.
 *
 * @param fromTs 집계 시작 타임스탬프 (옵셔널)
 * @param toTs   집계 종료 타임스탬프 (옵셔널)
 */
export function getStripStats(
  db: Database,
  fromTs?: number,
  toTs?: number,
  scope?: ProjectScope | null,
): StripStats {
  const buildRangeClause = (baseConditions: string[]): { sql: string; params: (number | string)[] } => {
    const conditions = [...baseConditions];
    const params: (number | string)[] = [];
    if (fromTs !== undefined) { conditions.push('timestamp >= ?'); params.push(fromTs); }
    if (toTs   !== undefined) { conditions.push('timestamp <= ?'); params.push(toTs); }
    if (scope) { const sc = scopeSql(scope); conditions.push(sc.sql); params.push(...sc.params); }
    return { sql: conditions.join(' AND '), params };
  };
  // archive 원행은 SQL 밖이라 프로젝트 범위를 JS 로 거른다.
  const archived = loadArchivedRequestRows(db, { fromTs, toTs }).filter((r) => inScope(scope, r.session_id));

  // 1. P95 duration_ms — 지정 기간 tool_call PostToolUse 레코드
  const durationSource = doneToolSource(db, { fromTs, toTs, scope, withDuration: true });
  const durationRange = buildRangeClause([durationSource.where]);
  const durationRows = db.query(`
    SELECT duration_ms
    FROM ${durationSource.from}
    WHERE ${durationRange.sql}
  `).all(...durationRange.params) as Array<{ duration_ms: number }>;

  // Hot + Archive duration 합쳐 정렬 후 P95(비가법 — 전체 표본 필요). archive 원행은 동일 필터 재현.
  const durations = [
    ...durationRows.map((r) => r.duration_ms),
    ...archived
      .filter((r) => r.type === 'tool_call' && r.event_type === 'tool' && r.duration_ms != null && r.duration_ms > 0)
      .map((r) => r.duration_ms),
  ].sort((a, b) => a - b);
  const p95_duration_ms = computeP95(durations.map((duration_ms) => ({ duration_ms })));

  // 2. 오류율 — 실패 ÷ (완료 + 실패). 실패한 호출은 완료 행(event_type='tool')이 없고
  //    PostToolUseFailure 이벤트로만 남는다. 판정 기준은 tool-failure.ts(사용자 중단 제외).
  const doneSource = doneToolSource(db, { fromTs, toTs, scope, withDuration: false });
  const doneRange = buildRangeClause([doneSource.where]);
  const doneRow = db.query(`
    SELECT COUNT(*) AS total
    FROM ${doneSource.from}
    WHERE ${doneRange.sql}
  `).get(...doneRange.params) as { total: number };

  let completed = doneRow.total;
  for (const r of archived) {
    if (r.type === 'tool_call' && r.event_type === 'tool') completed++;
  }
  const errors = readFailureCounts(db, { fromTs, toTs, scope, sourceOnly: true }, () => '').get('') ?? 0;
  const total = completed + errors;

  const error_rate = total > 0 ? errors / total : 0;

  return {
    p95_duration_ms,
    error_rate: Math.round(error_rate * 10_000) / 10_000,
  };
}
