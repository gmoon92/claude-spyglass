/**
 * 끝난 도구 행의 좁은 사본(tool_calls, Migration 092) — 어느 표에서 읽을지 고르고, 지난 행을 채운다.
 *
 * 책임:
 *  - toolCallSource: 물은 기간이 사본에 다 들어 있으면 사본, 아니면 requests 를 읽게 한다. 두 표의 결과는 같고,
 *    사본은 넓은 행을 찾아 읽지 않아 파일 캐시가 비어도 빠르다.
 *  - backfillToolCalls: 092 이전에 쌓인 행을 최신부터 조금씩 옮긴다. 새 행은 092 의 트리거가 맞춘다.
 *  - checkToolCalls: 사본이 원본과 같은지 견주고, 다르면 고친다.
 *
 * 채운 범위는 metadata 에만 둔다. 조회는 읽기 전용 Worker 에서도 돌므로 메모리에 두면 서로 어긋난다.
 * 호출 흐름: aggregate-tool·aggregate-latency·aggregate-strip → toolCallSource,
 *   server runtime/tool-calls-sync.ts → backfillToolCalls·checkToolCalls
 */

import type { Database } from 'bun:sqlite';
import { getMetadata, setMetadata } from '../metadata';

/** 이 시각부터 지금까지의 도구 행은 사본에 모두 있다. 0 이면 전체. 값이 없으면 아직 하나도 채우지 않았다. */
export const TOOL_CALLS_COVERED_KEY = 'tool_calls_covered_from';

const COLUMNS = `timestamp, id, session_id, event_type, tool_name, tool_detail, duration_ms, tokens_confidence,
  api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens`;
const FROM_REQUESTS = COLUMNS.replace('tool_detail', "CASE WHEN tool_name IN ('Agent', 'Skill') THEN tool_detail END");

/** 사본에 담는 행 — 092 트리거의 조건과 같다. */
const IS_TOOL_CALL = `type = 'tool_call' AND (event_type IS NULL OR event_type = 'tool')`;

export interface ToolCallSource {
  table: 'tool_calls' | 'requests';
  /** 끝난 도구 행만 남기는 조건. 사본은 이미 그 행뿐이라 '1=1' 이다. */
  where: string;
}

/** fromTs 이후(없으면 전체)의 끝난 도구 행을 읽을 표. */
export function toolCallSource(db: Database, fromTs?: number): ToolCallSource {
  const covered = getMetadata(db, TOOL_CALLS_COVERED_KEY);
  return covered !== null && Number(covered) <= (fromTs ?? 0)
    ? { table: 'tool_calls', where: '1=1' }
    : { table: 'requests', where: IS_TOOL_CALL };
}

/** upper 앞의 requests 행 stepRows 개가 든 구간의 시작 시각. 그만큼 없으면 floor. */
function stepStart(db: Database, upper: number, stepRows: number, floor: number): number {
  const edge = db.query('SELECT timestamp AS t FROM requests WHERE timestamp >= ? AND timestamp < ? ORDER BY timestamp DESC LIMIT 1 OFFSET ?')
    .get(floor, upper, stepRows - 1) as { t: number } | null;
  return edge?.t ?? floor;
}

const IN_RANGE = 'timestamp >= ? AND timestamp < ?';
const ORIGINAL = `SELECT ${FROM_REQUESTS} FROM requests WHERE ${IN_RANGE} AND ${IS_TOOL_CALL}`;
const COPY = `SELECT ${COLUMNS} FROM tool_calls WHERE ${IN_RANGE}`;

/**
 * 채우지 않은 행 중 가장 최신 것부터 requests 행 stepRows 개만큼의 구간을 옮긴다. 다 채웠으면 true.
 *
 * 행과 범위를 한 트랜잭션에 적어, 범위 안에 빠진 행이 보이는 순간이 없다. 구간의 행을 트리거가 먼저 넣었으면
 * 그 값이 최신이므로 그대로 둔다(OR IGNORE).
 */
export function backfillToolCalls(db: Database, stepRows = 500): boolean {
  const step = db.transaction(() => {
    const covered = getMetadata(db, TOOL_CALLS_COVERED_KEY);
    const upper = covered === null ? Number.MAX_SAFE_INTEGER : Number(covered);
    if (upper <= 0) return true;
    const lower = stepStart(db, upper, stepRows, 0);
    db.query(`INSERT OR IGNORE INTO tool_calls (${COLUMNS}) ${ORIGINAL}`).run(lower, upper);
    setMetadata(db, TOOL_CALLS_COVERED_KEY, String(lower));
    return lower <= 0;
  });
  // 읽고 나서 쓰므로 처음부터 쓰기 잠금을 잡는다 — 그사이 정리 Worker 가 쓰면 기다리지 않고 바로 실패한다.
  return step.immediate();
}

export interface ToolCallsCheckStep {
  /** 다음에 볼 구간의 끝(이 시각 앞). from 과 같으면 다 봤다. */
  next: number;
  /** 원본과 다르거나, 한쪽에만 있던 행 수. */
  mismatched: number;
}

/**
 * [from, upper) 의 끝에서 requests 행 stepRows 개만큼을 원본과 행끼리 견준다. 다르면 그 구간을 원본에서 다시 옮긴다.
 * 트리거가 놓친 쓰기를 찾는 안전망이다 — 평소에는 0 이고, 0 이 아니면 트리거를 고쳐야 한다.
 */
export function checkToolCalls(db: Database, from: number, upper: number, stepRows = 500): ToolCallsCheckStep {
  const step = db.transaction((): ToolCallsCheckStep => {
    const lower = stepStart(db, upper, stepRows, from);
    const { n } = db.query(`
      SELECT COUNT(DISTINCT id) AS n FROM (
        SELECT * FROM (${ORIGINAL} EXCEPT ${COPY})
        UNION ALL
        SELECT * FROM (${COPY} EXCEPT ${ORIGINAL})
      )`).get(lower, upper, lower, upper, lower, upper, lower, upper) as { n: number };
    if (n > 0) {
      db.query(`DELETE FROM tool_calls WHERE ${IN_RANGE}`).run(lower, upper);
      db.query(`INSERT INTO tool_calls (${COLUMNS}) ${ORIGINAL}`).run(lower, upper);
    }
    return { next: lower, mismatched: n };
  });
  return step.immediate();
}
