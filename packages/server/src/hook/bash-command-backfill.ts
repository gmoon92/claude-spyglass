/**
 * hook 모듈 — 082 이전 Bash 행의 원문 명령 채우기 (5.0.1, Migration 082)
 *
 * 왜 있나:
 *   082 부터 훅이 Bash 원문 명령을 requests.tool_command 에 같이 남긴다(storage request/write.ts toolCommandOf).
 *   그 전 행은 NULL 이라 규칙 기반 놓침(HR2)이 행마다 request_payloads 를 읽어야 했다. 원문은 payload 에 있어
 *   (평문·zstd·AES 중 하나) SQL 로는 못 풀어 TS 로 풀어 채운다.
 *
 * 규칙:
 *   - 대상: tool_name='Bash' AND tool_command IS NULL (082 부분 색인 idx_requests_bash_command_pending).
 *   - 원문을 못 구하면(payload 만료·손상·키 없음) '' 로 표시해 다시 고르지 않는다. 읽는 쪽은 ''·NULL 을 "모름" 으로 본다.
 *   - 쓰기는 새 행과 같은 정책(storage encodeRequestPreview — 암호화를 켜면 암호화).
 *   - 멱등: 이미 값이 있는 행은 고르지 않는다. 배치마다 짧은 트랜잭션, 서버 시작을 막지 않게 호출처가 나눠 부른다.
 *
 * 호출 흐름: runtime/lifecycle.ts startBashCommandBackfill → (setTimeout 배치 반복) backfillBashToolCommands
 * 의존성: @spyglass/storage decodeText·encodeRequestPreview·toolCommandOf·logVerbose
 */

import type { Database } from 'bun:sqlite';
import { decodeText, encodeRequestPreview, logVerbose, toolCommandOf } from '@spyglass/storage';

export interface BashCommandBackfillOptions {
  /** payload 암호화 키(getActiveKey). null 이면 암호문 payload 는 못 풀어 '' 로 표시. */
  key: Buffer | null;
  /** 한 배치(트랜잭션) 행 수. 기본 500. */
  batchSize?: number;
  /** 이번 호출에서 돌 배치 수 상한. 기본 무제한(끝날 때까지). */
  maxBatches?: number;
}

export interface BashCommandBackfillResult {
  updated: number;
  /** 그중 원문을 못 구해 '' 로 표시한 수 */
  missing: number;
  /** 남은 대상 행이 없으면 true */
  done: boolean;
}

const SQL_PENDING = `
  SELECT r.id, p.payload, p.payload_algo
    FROM requests r
    LEFT JOIN request_payloads p ON p.request_id = r.id
   WHERE r.tool_name = 'Bash' AND r.tool_command IS NULL
   ORDER BY r.timestamp
   LIMIT ?
`;
const SQL_SET = `UPDATE requests SET tool_command = ?, tool_command_algo = ? WHERE id = ? AND tool_command IS NULL`;

export function backfillBashToolCommands(db: Database, opts: BashCommandBackfillOptions): BashCommandBackfillResult {
  const batchSize = opts.batchSize ?? 500;
  const maxBatches = opts.maxBatches ?? Number.POSITIVE_INFINITY;
  const result: BashCommandBackfillResult = { updated: 0, missing: 0, done: false };
  const select = db.query(SQL_PENDING);
  const update = db.query(SQL_SET);

  for (let batch = 0; batch < maxBatches; batch++) {
    const rows = select.all(batchSize) as Array<{ id: string; payload: string | null; payload_algo: string | null }>;
    if (rows.length === 0) { result.done = true; return result; }
    db.transaction(() => {
      for (const r of rows) {
        const command = toolCommandOf('Bash', decodeOrNull(r.payload, r.payload_algo, opts.key));
        if (command === null) {
          update.run('', null, r.id);
          result.missing++;
        } else {
          const enc = encodeRequestPreview(command);
          update.run(enc.value, enc.algo, r.id);
        }
        result.updated++;
      }
    })();
    if (rows.length < batchSize) { result.done = true; return result; }
  }
  return result;
}

function decodeOrNull(value: string | null, algo: string | null, key: Buffer | null): string | null {
  if (value == null) return null;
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
 * 서버 시작 뒤 배경으로 채운다 — 서버 시작을 막지 않는다.
 * isCurrent 가 false 가 되면(서버가 멈췄거나 DB 가 바뀜) 멈춘다. 실패는 경고만 남기고 멈춘다(다음 시작 때 이어 한다).
 */
export function startBashCommandBackfill(db: Database, key: Buffer | null, isCurrent: () => boolean): void {
  let total = 0;
  let missing = 0;
  const tick = (): void => {
    if (!isCurrent()) return;
    try {
      const r = backfillBashToolCommands(db, { key, maxBatches: BATCHES_PER_TICK });
      total += r.updated;
      missing += r.missing;
      if (!r.done) { setTimeout(tick, TICK_MS).unref?.(); return; }
      if (total > 0) logVerbose(`[Server] bash command backfilled: ${total} row(s) (${missing} without payload)`);
    } catch (err) {
      console.warn('[Server] bash command backfill stopped:', err);
    }
  };
  setTimeout(tick, TICK_MS).unref?.();
}
