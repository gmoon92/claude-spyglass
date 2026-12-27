/**
 * hook 모듈 — 4.17 이전 프롬프트 행의 턴 출처 채우기 (DF3, ADR-008 결정 1, CON-028)
 *
 * 왜 있나:
 *   Migration 078 이전 프롬프트 행은 prompt_origin 이 NULL(미분류)이다. 원문 프롬프트는 requests.preview
 *   (앞 2,000자)에 있지만 평문·zstd 압축·AES 암호화 중 하나라 SQL 로는 못 푼다 → TS 로 풀어 분류한다.
 *
 * 규칙:
 *   - 대상: type='prompt' AND prompt_origin IS NULL (078 부분 색인 idx_requests_prompt_origin_pending).
 *   - preview 가 없거나 풀 수 없으면(키 없음·손상) 'unknown' — 다시 고르지 않게 값을 남긴다(판정 보류, CON-027).
 *   - 멱등: 이미 값이 있는 행은 고르지 않는다. 같은 행을 두 번 써도 같은 값이다(분류가 순수 함수).
 *   - 배치마다 짧은 트랜잭션 — 쓰기 잠금을 오래 잡지 않는다. 서버 시작을 막지 않게 호출처가 나눠 부른다.
 *   - 보관(archive) 파일로 옮겨진 행은 대상이 아니다(읽는 쪽이 필요하면 같은 classifyPromptOrigin 으로 판정).
 *   - 자동으로 매긴 턴을 머리로 한 턴 단위 히트 요약(080, E4) 행은 지운다 — 사람 턴 묶음이 아니었던 것이다.
 *     규칙이 바뀌어 다시 매길 때(085: 도구가 넣은 프롬프트) 옛 요약에 남은 가짜 사람 묶음을 걷어 낸다. 원래 자동 턴에는 요약 행이 없다.
 *
 * 호출 흐름: runtime/lifecycle.ts startPromptOriginBackfill → (setTimeout 배치 반복) backfillPromptOrigins
 * 의존성: @spyglass/storage decodeText, ./prompt-origin
 */

import type { Database } from 'bun:sqlite';
import { decodeText, logVerbose } from '@spyglass/storage';
import { classifyPromptOrigin, type PromptOrigin } from './prompt-origin';

export interface PromptOriginBackfillOptions {
  /** preview 암호화 키(getActiveKey). null 이면 암호문 행은 unknown. */
  key: Buffer | null;
  /** 한 배치(트랜잭션) 행 수. 기본 500. */
  batchSize?: number;
  /** 이번 호출에서 돌 배치 수 상한. 기본 무제한(끝날 때까지). */
  maxBatches?: number;
}

export interface PromptOriginBackfillResult {
  updated: number;
  byOrigin: Record<PromptOrigin, number>;
  /** 남은 미분류 행이 없으면 true. */
  done: boolean;
}

// 색인을 지정하지 않으면 플래너가 (type) 색인을 골라, 채울 행이 없어도 서버를 시작할 때마다 프롬프트 전부를 읽는다(1.7만 행에 1~2초).
// 이 색인은 prompt_origin 열과 같은 마이그레이션(078)이 만들어, 열이 있으면 늘 있다.
const SQL_PENDING = `
  SELECT id, session_id, turn_id, preview, preview_algo
  FROM requests INDEXED BY idx_requests_prompt_origin_pending
  WHERE type = 'prompt' AND prompt_origin IS NULL
  ORDER BY timestamp
  LIMIT ?
`;
const SQL_SET = `UPDATE requests SET prompt_origin = ? WHERE id = ? AND prompt_origin IS NULL`;
const SQL_DROP_SUMMARY = `DELETE FROM turn_hit_summary WHERE session_id = ? AND turn_id = ?`;

export function backfillPromptOrigins(db: Database, opts: PromptOriginBackfillOptions): PromptOriginBackfillResult {
  const batchSize = opts.batchSize ?? 500;
  const maxBatches = opts.maxBatches ?? Number.POSITIVE_INFINITY;
  const result: PromptOriginBackfillResult = { updated: 0, byOrigin: { human: 0, auto: 0, unknown: 0 }, done: false };
  const select = db.query(SQL_PENDING);
  const update = db.query(SQL_SET);
  // 080 이전 스키마(마이그레이션 전 사본 등)에는 요약 표가 없다 — 그때는 출처만 채운다.
  const hasSummary = db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'turn_hit_summary'").get() !== null;
  const dropSummary = hasSummary ? db.query(SQL_DROP_SUMMARY) : null;

  for (let batch = 0; batch < maxBatches; batch++) {
    const rows = select.all(batchSize) as Array<{
      id: string; session_id: string; turn_id: string | null; preview: string | null; preview_algo: string | null;
    }>;
    if (rows.length === 0) { result.done = true; return result; }
    db.transaction(() => {
      for (const r of rows) {
        const origin = r.preview == null ? 'unknown' : classifyPromptOrigin(decodeOrNull(r.preview, r.preview_algo, opts.key));
        update.run(origin, r.id);
        if (origin === 'auto' && r.turn_id) dropSummary?.run(r.session_id, r.turn_id);
        result.updated++;
        result.byOrigin[origin]++;
      }
    })();
    if (rows.length < batchSize) { result.done = true; return result; }
  }
  return result;
}

/** 풀지 못하면 null → classifyPromptOrigin 이 unknown 으로 둔다. */
function decodeOrNull(value: string, algo: string | null, key: Buffer | null): string | null {
  try {
    return decodeText(value, algo, key);
  } catch {
    return null;
  }
}

/** 배치 사이 쉬는 시간 — 수집(훅 쓰기)과 번갈아 돌게 한다. */
const TICK_MS = 200;
/** 한 번 깨어날 때 돌 배치 수(× 500행). */
const BATCHES_PER_TICK = 4;

/**
 * 서버 시작 뒤 배경으로 채운다 — 서버 시작을 막지 않는다(CON-028).
 * isCurrent 가 false 가 되면(서버가 멈췄거나 DB 가 바뀜) 멈춘다. 실패는 경고만 남기고 멈춘다(다음 시작 때 이어 한다).
 */
export function startPromptOriginBackfill(db: Database, key: Buffer | null, isCurrent: () => boolean): void {
  const total: Record<PromptOrigin, number> = { human: 0, auto: 0, unknown: 0 };
  const tick = (): void => {
    if (!isCurrent()) return;
    try {
      const r = backfillPromptOrigins(db, { key, maxBatches: BATCHES_PER_TICK });
      for (const o of Object.keys(total) as PromptOrigin[]) total[o] += r.byOrigin[o];
      if (!r.done) { setTimeout(tick, TICK_MS).unref?.(); return; }
      const n = total.human + total.auto + total.unknown;
      if (n > 0) logVerbose(`[Server] prompt origin backfilled: ${n} row(s) (human ${total.human}, auto ${total.auto}, unknown ${total.unknown})`);
    } catch (err) {
      console.warn('[Server] prompt origin backfill stopped:', err);
    }
  };
  setTimeout(tick, TICK_MS).unref?.();
}
