/**
 * 많이 쓴 부탁 — 기간 안의 모델 호출을 부탁에 붙여(asks.ts) 무게로 세운다. 응답의 모양은 @spyglass/types top-asks.ts.
 *
 * 대화 이름과 친 말은 사람 것인지 가리는 규칙이 서버에 있어 여기서 주지 않는다. 누가 맡긴 일인지는 queries/handed-from.ts 가 찾는다.
 * 호출자: server routes/usage-today.ts (GET /api/usage/top-asks)
 */
import type { Database } from 'bun:sqlite';
import type { TopAsk, TopAsksResponse } from '@spyglass/types';
import { USAGE_WEIGHT } from '../../domain/usage-weight';
import { attachToAsks } from './asks';
import { callRows } from './usage-rows';

export type TopAskRow = Omit<TopAsk, 'name' | 'ask' | 'from'>;

/** rows 는 많이 쓴 것부터 하나씩 읽는다 — 내 부탁이 나올 때까지만 본다. */
export function getTopAsks(db: Database, range: { fromTs?: number; toTs?: number }): { weight: TopAsksResponse['weight']; rows: Iterable<TopAskRow> } {
  const { asks, weight } = attachToAsks(db, callRows(db, range.fromTs, range.toTs), range.fromTs, range.toTs);
  const role = db.query('SELECT hub_role AS role FROM sessions WHERE id = ?');
  function* rows(): Generator<TopAskRow> {
    for (const a of asks) {
      yield {
        requestId: a.requestId, sessionId: a.sessionId, turnId: a.turnId, worker: (role.get(a.sessionId) as { role: string | null } | null)?.role === 'worker', at: a.at,
        share: a.weight / weight, calls: a.calls, rereadShare: (a.cacheRead * USAGE_WEIGHT.cacheRead) / a.weight,
      };
    }
  }
  return { weight, rows: rows() };
}

/** 그 입력으로 시작한 턴. */
export const turnOfPrompt = (db: Database, requestId: string): string | null =>
  (db.query('SELECT turn_id AS turnId FROM requests WHERE id = ?').get(requestId) as { turnId: string | null } | null)?.turnId ?? null;
