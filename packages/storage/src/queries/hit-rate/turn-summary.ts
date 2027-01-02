/**
 * queries/hit-rate/turn-summary.ts — 턴 단위 히트 요약(5.1 E4, Migration 080) 쓰기·읽기
 *
 * 한 행 = 사람 턴 묶음 하나 × 규칙 문서 하나의 판정. 원천은 server hit-rate/judge.ts 의 turns(판정을 복제하지 않는다).
 * 원본이 30일 뒤 정리돼도 365일 남는다(정리는 session/retention.ts pruneSummaryTables — 요약 표 공통 규칙).
 *
 * 호출: server 유지보수(원본 정리 전 스냅샷) → upsertTurnHitSummary. 읽기는 기간 단위 listTurnHitSummary,
 *   세션 단위 listSessionTurnMisses(5.2 턴별 놓침).
 */
import type { Database } from 'bun:sqlite';

/** 발췌 상한 — 판정이 만든 명령 조각 그대로(원문 재저장 금지, CON-031). 더 긴 값이 와도 잘라서 넣는다. */
export const TURN_EXCERPT_MAX = 120;

export interface TurnHitSummaryRow {
  session_id: string;
  turn_id: string;
  turn_at: number;
  origin: 'human' | 'unknown';
  doc: string;
  kind: string;
  verdict: 'called' | 'guided' | 'direct' | 'manual' | 'held';
  /** 보류한 까닭(Migration 105). verdict 가 held 일 때만 뜻이 있다. 'broad' 는 settleOldMisses 만 적는다. */
  held_why?: 'compacted' | 'broad' | null;
  /** called 가 갈라 실행된(forked) 것뿐이다(Migration 106). */
  forked?: boolean;
  excerpt: string | null;
}

const SQL_UPSERT = `
  INSERT INTO turn_hit_summary (session_id, turn_id, turn_at, hour_ts, origin, doc, kind, verdict, held_why, forked, excerpt, computed_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(session_id, turn_id, kind, doc) DO UPDATE SET
    turn_at = excluded.turn_at, hour_ts = excluded.hour_ts, origin = excluded.origin,
    verdict = excluded.verdict, held_why = excluded.held_why, forked = excluded.forked, excerpt = excluded.excerpt, computed_at = excluded.computed_at
`;

/** 규칙과 엮이지 않은 묶음을 뜻하는 행(doc '') — 다시 판정해 문서 행이 생긴 묶음에는 맞지 않는다. */
const SQL_DROP_UNRULED = `DELETE FROM turn_hit_summary WHERE session_id = ? AND turn_id = ? AND kind = '' AND doc = ''`;

/** 판정을 넣는다 — 같은 묶음 × 문서는 갱신(멱등). 한 트랜잭션. @returns 넣은 행 수 */
export function upsertTurnHitSummary(db: Database, rows: ReadonlyArray<TurnHitSummaryRow>, computedAt: number): number {
  if (rows.length === 0) return 0;
  const stmt = db.query(SQL_UPSERT);
  const dropUnruled = db.query(SQL_DROP_UNRULED);
  db.transaction(() => {
    for (const r of rows) {
      const hourTs = Math.floor(r.turn_at / 1000 / 3600) * 3600;
      const excerpt = r.excerpt == null ? null : r.excerpt.slice(0, TURN_EXCERPT_MAX);
      stmt.run(r.session_id, r.turn_id, r.turn_at, hourTs, r.origin, r.doc, r.kind, r.verdict, r.held_why ?? null, r.forked ? 1 : 0, excerpt, computedAt);
      if (r.doc !== '') dropUnruled.run(r.session_id, r.turn_id);
    }
  })();
  return rows.length;
}

/** 그 차례부터 대화에 글이 실려 있었다는 판정. 갈라 부른 것은 글이 그 대화에 실리지 않는다. */
export const TEXT_LOADED = "verdict IN ('called', 'direct', 'guided') AND forked IS NOT 1";

/** 다음 정리 때 원본이 남은 기간을 모두 다시 판정하게 한다. */
export const judgeAllAgain = (db: Database): void =>
  void db.query("DELETE FROM metadata WHERE key IN ('turn_hit_summary.backfilled_at', 'turn_hit_summary.snapshot_to')").run();

export const hasTurnHits = (db: Database): boolean => db.query('SELECT 1 FROM turn_hit_summary LIMIT 1').get() !== null;

/**
 * 다시 판정하지 못한 놓침을 지금의 규칙에 맞춘다. 원본이 지워진 기간의 것이 남는다.
 *  - 그 대화에서 앞서 부른 문서면 보류한다. 압축이 없었으면 그때 이미 '지침 적용 중' 으로 적혔다.
 *  - 명령 이름 하나뿐인 규칙(broad)의 것도 보류한다. 그 명령으로 다른 일을 한 것까지 맞아 세지 않는다.
 * 줄과 명령 조각은 되살릴 수 없어 지우지 않는다. 두 번 해도 같다.
 * @param judgedAt 이 시각에 판정한 행은 새 규칙으로 나온 것이라 두고, 그 앞의 것만 본다.
 */
export function settleOldMisses(db: Database, judgedAt: number, broad: readonly string[]): void {
  db.transaction(() => {
    db.query(`UPDATE turn_hit_summary SET verdict = 'held', held_why = 'broad'
      WHERE verdict = 'manual' AND doc IN (SELECT value FROM json_each(?))`).run(JSON.stringify(broad));
    db.query(`UPDATE turn_hit_summary AS t SET verdict = 'held', held_why = 'compacted'
      WHERE verdict = 'manual' AND computed_at < ? AND EXISTS (SELECT 1 FROM turn_hit_summary p
        WHERE p.session_id = t.session_id AND p.kind = t.kind AND p.doc = t.doc AND p.turn_at < t.turn_at AND ${TEXT_LOADED})`).run(judgedAt);
  })();
}

/** 기간 안 판정(묶음 시각 기준, 오래된 것부터). */
export function listTurnHitSummary(db: Database, range: { fromTs: number; toTs: number }): TurnHitSummaryRow[] {
  return db.query(
    `SELECT session_id, turn_id, turn_at, origin, doc, kind, verdict, held_why, excerpt
       FROM turn_hit_summary
      WHERE turn_at >= ? AND turn_at <= ?
      ORDER BY turn_at, session_id, turn_id, doc`,
  ).all(range.fromTs, range.toTs) as TurnHitSummaryRow[];
}

export type DocTurnUse = Pick<TurnHitSummaryRow, 'session_id' | 'turn_id' | 'turn_at' | 'doc' | 'kind' | 'verdict' | 'held_why'>;

/**
 * 사용된 날을 가리는 데 쓰는 판정. 글이 실려 있어 그대로 따른 것, 「/이름」으로 부른 것, 사용했는지 모르는 것(보류)이다.
 * 보류 가운데 broad 는 글이 실려 있지 않았던 것이라 사용이 아닌 줄 안다.
 * 도구로 부른 것(called)은 부른 시각까지 적힌 stats_meta_usage_hourly 에서 읽는다. 여기에는 요청을 보낸 시각뿐이다.
 */
export const tellsUse = (r: Pick<TurnHitSummaryRow, 'doc' | 'verdict' | 'held_why'>): boolean =>
  r.doc !== '' && (r.verdict === 'guided' || r.verdict === 'direct' || (r.verdict === 'held' && r.held_why !== 'broad'));

/** 저장된 판정 가운데 tellsUse 인 것 모두(365일). */
export const listDocTurnUses = (db: Database): DocTurnUse[] =>
  db.query(`SELECT session_id, turn_id, turn_at, doc, kind, verdict, held_why FROM turn_hit_summary
    WHERE doc <> '' AND (verdict IN ('guided', 'direct') OR (verdict = 'held' AND held_why IS NOT 'broad'))`).all() as DocTurnUse[];

/** 세션 하나의 규칙 기반 놓침 행 — 판정 'manual' 만(묶음 행 doc '' 은 보류 표시라 빠진다). */
export interface SessionTurnMissRow {
  turn_id: string;
  turn_at: number;
  doc: string;
  kind: string;
  excerpt: string | null;
}

/**
 * 세션 하나의 놓침 판정(턴 시각 순). 기본 키(session_id, turn_id, kind, doc) 앞부분으로 찾는다.
 * 호출: server hit-rate/session-misses.ts → GET /api/sessions/:id/misses (5.2 턴별 놓침).
 */
export function listSessionTurnMisses(db: Database, sessionId: string): SessionTurnMissRow[] {
  return db.query(
    `SELECT turn_id, turn_at, doc, kind, excerpt
       FROM turn_hit_summary
      WHERE session_id = ? AND verdict = 'manual' AND doc <> ''
      ORDER BY turn_at, turn_id, doc`,
  ).all(sessionId) as SessionTurnMissRow[];
}
