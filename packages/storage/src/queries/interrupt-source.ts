/**
 * queries/interrupt-source.ts — 문서 중단 출처(5.1 K12).
 *
 * 책임:
 *  - markToolUsesInterrupted: 대화 본문에서 읽은 중단 tool_use_id 를 같은 세션의 Skill·Agent 호출 행에 잇는다
 *    (requests.tool_interrupted = 1). 사용자가 Skill·Agent 를 멈추면 PostToolUse 가 오지 않아 훅으로는 셀 수 없다.
 *    행은 대기 중(pre_tool)으로 남을 수 있어 event_type 을 가리지 않는다. 다른 도구는 마찰 신호가 따로 센다.
 *  - ensureInterruptSourceSince / getInterruptSourceSince: 이 출처가 처음 켜진 시각(ms). 그 전 기간의 중단은
 *    0 이 아니라 '셀 수 없음' 이다 — 문서 건강이 기간과 비교해 null 로 내린다.
 *
 * 의존성: metadata.
 * 호출 흐름: server proxy/handler/persist.ts → markToolUsesInterrupted,
 *   server runtime/lifecycle.ts(부팅) → ensureInterruptSourceSince, server docs-health/overview.ts → getInterruptSourceSince.
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, setMetadata } from './metadata';

const SINCE_KEY = 'interrupt_source_since';

export function markToolUsesInterrupted(db: Database, sessionId: string | null, toolUseIds: readonly string[]): number {
  if (!sessionId || toolUseIds.length === 0) return 0;
  const marks = toolUseIds.map(() => '?').join(',');
  // +session_id: 세션 색인을 쓰지 않게 한다 — 통계가 없는 DB 에서 세션의 행을 모두 읽지 않고 tool_use_id 색인을 탄다.
  const res = db.prepare(`
    UPDATE requests SET tool_interrupted = 1
     WHERE +session_id = ? AND tool_use_id IN (${marks})
       AND tool_name IN ('Skill', 'Agent')
       AND (tool_interrupted IS NULL OR tool_interrupted != 1)
  `).run(sessionId, ...toolUseIds);
  return res.changes;
}

export function getInterruptSourceSince(db: Database): number | null {
  const v = getMetadata(db, SINCE_KEY);
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function ensureInterruptSourceSince(db: Database, now: number): number {
  const existing = getInterruptSourceSince(db);
  if (existing != null) return existing;
  setMetadata(db, SINCE_KEY, String(now));
  return now;
}
