/**
 * 부탁 하나가 비싼 까닭 — API 를 부른 횟수와, 그 무게 가운데 쌓인 대화를 다시 읽은 몫.
 *
 * 호출은 같은 세션에서 바로 앞의 부탁에 붙인다. 캐시 쓰기는 새로 담은 것이라 다시 읽은 몫이 아니다.
 * 호출자: server routes/requests.ts (GET /api/requests/top)
 */
import type { Database } from 'bun:sqlite';
import { USAGE_WEIGHT, usageWeight, type TokenParts } from '../../domain/usage-weight';

export interface AskCost {
  calls: number | null;
  /** 0~1 */
  rereadShare: number | null;
}

/** 그때의 부탁. 부탁이 없거나 호출 기록이 없으면(오래되어 지움, 아직 세지 않음) 모두 null. */
export function askCostAt(db: Database, sessionId: string, at: number): AskCost {
  const asked = (order: 'DESC' | 'ASC', op: '<=' | '>', ts: number): number | undefined => (db.query(`
    SELECT timestamp FROM requests WHERE session_id = ? AND type = 'prompt' AND turn_id IS NOT NULL AND timestamp ${op} ?
     ORDER BY timestamp ${order} LIMIT 1
  `).get(sessionId, ts) as { timestamp: number } | null)?.timestamp;
  const from = asked('DESC', '<=', at);
  if (from === undefined) return { calls: null, rereadShare: null };
  const sum = db.query(`
    SELECT COUNT(*) AS calls, COALESCE(SUM(tokens_input), 0) AS input, COALESCE(SUM(tokens_output), 0) AS output,
           COALESCE(SUM(cache_creation_tokens), 0) AS cacheCreation, COALESCE(SUM(cache_read_tokens), 0) AS cacheRead
      FROM api_calls WHERE session_id = ? AND ts >= ? AND ts < ?
  `).get(sessionId, from, asked('ASC', '>', from) ?? Number.MAX_SAFE_INTEGER) as TokenParts & { calls: number };
  const weight = usageWeight(sum);
  if (weight === 0) return { calls: null, rereadShare: null };
  return { calls: sum.calls, rereadShare: (sum.cacheRead * USAGE_WEIGHT.cacheRead) / weight };
}
