/**
 * queries/hit-rate/compactions.ts — 여러 세션의 컨텍스트 압축 시각
 *
 * 책임: 앞서 부른 문서가 아직 실려 있나(server hit-rate/standing.ts) 를 가르는 시각만 준다. 압축 한 번에 PreCompact·SessionStart(compact)·
 *   PostCompact 가 함께 오고, 시작인지 끝인지만 가려 준다. 압축 이력·토큰은 queries/compaction.ts.
 *
 * - 세션마다 따로 묻지 않고 기간 안 압축 이벤트를 색인(event_type, timestamp)으로 한 번에 읽어 고른다 — 이런 이벤트는 드물고,
 *   세션 색인으로 가면 그 세션의 모든 이벤트를 읽는다. 원문(payload)은 읽지도 풀지도 않는다.
 *
 * 호출자: server `hit-rate/service.ts`(규칙 판정).
 */

import type { Database } from 'bun:sqlite';
import { archiveHasRowsInRange } from '../../archive';
import { getEventsByTypesInRange } from '../event';

const COMPACTION_EVENT_TYPES = ['PreCompact', 'SessionStart', 'PostCompact'];
/** 보관 파일에서 읽을 때의 한 세션 상한 — 한 세션의 기간 안 압축은 많아야 수백 번이다. */
const ARCHIVE_EVENT_LIMIT = 5_000;

export interface CompactionTime {
  session_id: string;
  at: number;
  /** 압축을 시작한 때(PreCompact)인가. 아니면 끝난 뒤의 표시다. */
  begins: boolean;
}

/** 기간(양 끝 포함) 안, 고른 세션들의 압축 시각. 순서는 정하지 않는다. */
export function listCompactionTimes(
  db: Database,
  range: { fromTs: number; toTs: number },
  sessionIds: Iterable<string>,
): CompactionTime[] {
  const wanted = new Set(sessionIds);
  if (wanted.size === 0) return [];
  // 보관 파일로 나간 이벤트가 기간에 있으면 Hot/보관을 합치는 공용 조회로 읽는다.
  if (archiveHasRowsInRange(db, 'claude_events', range.fromTs, range.toTs + 1)) {
    return [...wanted].flatMap((sessionId) =>
      getEventsByTypesInRange(db, { eventTypes: COMPACTION_EVENT_TYPES, ...range, sessionId, limit: ARCHIVE_EVENT_LIMIT })
        .filter((e) => e.event_type !== 'SessionStart' || e.source === 'compact')
        .map((e) => ({ session_id: e.session_id, at: e.timestamp, begins: e.event_type === 'PreCompact' })),
    );
  }
  const rows = db
    .query(
      `SELECT session_id, timestamp AS at, event_type = 'PreCompact' AS begins FROM claude_events
        WHERE event_type IN (${COMPACTION_EVENT_TYPES.map(() => '?').join(', ')}) AND timestamp >= ? AND timestamp <= ?
          AND CASE event_type WHEN 'SessionStart' THEN source = 'compact' ELSE 1 END`,
    )
    .all(...COMPACTION_EVENT_TYPES, range.fromTs, range.toTs) as Array<Omit<CompactionTime, 'begins'> & { begins: number }>;
  return rows.filter((r) => wanted.has(r.session_id)).map((r) => ({ ...r, begins: r.begins === 1 }));
}
