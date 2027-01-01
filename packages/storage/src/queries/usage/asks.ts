/**
 * 모델 호출을 부탁에 붙인다 — 같은 대화에서 그 호출과 같거나 앞선 마지막 부탁의 것이다. 하위 에이전트의 호출도 든다.
 *
 * 앞선 부탁이 없거나 대화를 모르는 호출은 unattached 다.
 * 호출자: queries/usage/top-asks.ts, queries/picture-asks.ts
 */
import type { Database } from 'bun:sqlite';
import { usageWeight } from '../../domain/usage-weight';
import type { UsageRow } from './usage-rows';

export interface AskUse {
  requestId: string;
  turnId: string;
  sessionId: string;
  at: number;
  weight: number;
  calls: number;
  cacheRead: number;
  /** 모델마다의 무게. */
  models: Map<string, number>;
}

interface Prompt { id: string; turn_id: string; timestamp: number }

/** calls 는 fromTs 부터의 것이다. 그보다 앞선 부탁은 이어지던 하나만 읽는다. */
export function attachToAsks(db: Database, calls: UsageRow[], fromTs = 0, toTs = Number.MAX_SAFE_INTEGER): { asks: AskUse[]; weight: number; unattached: number } {
  const prompts = db.query(`SELECT id, turn_id, timestamp FROM requests
    WHERE session_id = ?1 AND type = 'prompt' AND turn_id IS NOT NULL AND timestamp <= ?3 AND timestamp >= COALESCE(
      (SELECT timestamp FROM requests WHERE session_id = ?1 AND type = 'prompt' AND turn_id IS NOT NULL AND timestamp <= ?2 ORDER BY timestamp DESC LIMIT 1), 0)
    ORDER BY timestamp`);
  let weight = 0;
  let unattached = 0;
  const asks: AskUse[] = [];
  for (const [sessionId, own] of Map.groupBy(calls, (c) => c.sessionId)) {
    const of = sessionId === null ? [] : prompts.all(sessionId, fromTs, toTs) as Prompt[];
    const byAsk = new Map<Prompt, AskUse>();
    for (const c of own) {
      const w = usageWeight(c);
      weight += w;
      const ask = lastAtOrBefore(of, c.timestamp);
      if (!ask) { unattached += w; continue; }
      let use = byAsk.get(ask);
      if (!use) byAsk.set(ask, use = { requestId: ask.id, turnId: ask.turn_id, sessionId: sessionId!, at: ask.timestamp, weight: 0, calls: 0, cacheRead: 0, models: new Map() });
      use.weight += w;
      use.calls += c.calls;
      use.cacheRead += c.cacheRead;
      if (c.model) use.models.set(c.model, (use.models.get(c.model) ?? 0) + w);
    }
    asks.push(...byAsk.values());
  }
  return { asks: asks.filter((a) => a.calls > 0 && a.weight > 0).sort((a, b) => b.weight - a.weight || b.at - a.at), weight, unattached };
}

/** 앞선 것부터 늘어선 것에서 at 과 같거나 앞선 마지막 것. */
export function lastAtOrBefore<T extends { timestamp: number }>(rows: T[], at: number): T | undefined {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid]!.timestamp <= at) lo = mid + 1;
    else hi = mid;
  }
  return rows[lo - 1];
}
