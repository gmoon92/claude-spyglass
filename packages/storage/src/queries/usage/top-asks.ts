/**
 * 많이 쓴 부탁 — 기간 안의 모델 호출을 같은 세션에서 바로 앞의 부탁에 붙여 무게로 세운다. 응답의 모양은 @spyglass/types top-asks.ts.
 *
 * 앞선 부탁이 없거나 세션을 모르는 호출은 합에만 든다. 대화 이름과 친 말은 사람 것인지 가리는 규칙이 서버에 있어 여기서 주지 않는다.
 * 호출자: server routes/usage-today.ts (GET /api/usage/top-asks)
 */
import type { Database } from 'bun:sqlite';
import type { TopAsk, TopAsksResponse } from '@spyglass/types';
import { USAGE_WEIGHT, usageWeight } from '../../domain/usage-weight';
import { callRows } from './usage-rows';

export type TopAskRow = Omit<TopAsk, 'name' | 'ask'>;

interface Sum { sessionId: string; at: number; weight: number; calls: number; cacheRead: number }

export function getTopAsks(db: Database, range: { fromTs?: number; toTs?: number }, limit: number): { weight: TopAsksResponse['weight']; rows: TopAskRow[] } {
  const promptTimes = db.query("SELECT timestamp FROM requests WHERE session_id = ? AND type = 'prompt' AND turn_id IS NOT NULL ORDER BY timestamp");
  let total = 0;
  const sums: Sum[] = [];
  for (const [sessionId, calls] of Map.groupBy(callRows(db, range.fromTs, range.toTs), (c) => c.sessionId)) {
    const prompts = sessionId === null ? [] : (promptTimes.all(sessionId) as Array<{ timestamp: number }>).map((p) => p.timestamp);
    const byPrompt = new Map<number, Sum>();
    for (const c of calls) {
      const weight = usageWeight(c);
      total += weight;
      const at = lastAtOrBefore(prompts, c.timestamp);
      if (at === undefined) continue;
      let sum = byPrompt.get(at);
      if (!sum) byPrompt.set(at, sum = { sessionId: sessionId!, at, weight: 0, calls: 0, cacheRead: 0 });
      sum.weight += weight;
      sum.calls += c.calls;
      sum.cacheRead += c.cacheRead;
    }
    sums.push(...byPrompt.values());
  }
  const promptAt = db.query(`
    SELECT r.id AS requestId, r.turn_id AS turnId, s.hub_role AS role FROM requests r LEFT JOIN sessions s ON s.id = r.session_id
     WHERE r.session_id = ? AND r.type = 'prompt' AND r.turn_id IS NOT NULL AND r.timestamp = ? LIMIT 1
  `);
  return {
    weight: total,
    rows: sums.filter((s) => s.calls > 0 && s.weight > 0).sort((a, b) => b.weight - a.weight || b.at - a.at).slice(0, limit).map((s) => {
      const { requestId, turnId, role } = promptAt.get(s.sessionId, s.at) as { requestId: string; turnId: string; role: string | null };
      return {
        requestId, sessionId: s.sessionId, turnId, worker: role === 'worker', at: s.at,
        share: s.weight / total, calls: s.calls, rereadShare: (s.cacheRead * USAGE_WEIGHT.cacheRead) / s.weight,
      };
    }),
  };
}

/** 오름차순 시각에서 at 과 같거나 앞선 마지막 것. */
function lastAtOrBefore(times: number[], at: number): number | undefined {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= at) lo = mid + 1;
    else hi = mid;
  }
  return times[lo - 1];
}
