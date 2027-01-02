/**
 * worker.ts — 200ms 틱 outbox 폴링 워커
 *
 * 책임:
 *   - 부팅 시 1회 lazy connect + DDL apply.
 *   - 200ms 간격으로 outbox 에서 cursor 이후 batch 를 읽어 Ladybug 에 MERGE.
 *   - 회로 차단기 상태 존중 — OPEN 이면 tick no-op.
 *   - 어떤 단계 실패도 main loop 를 죽이지 않는다 (try/catch 흡수 + 회로 보고).
 *
 * 의존성:
 *   - @spyglass/storage (getOpenDatabase — outbox SELECT. DB 는 서버가 연다)
 *   - client.ts (LadybugClient — MERGE 실행)
 *   - runtime/flag (mode 판정)
 *   - runtime/circuit-breaker (실패 보고 + traffic 허용 체크)
 *   - sync/cursor (마지막 처리 id 영속화)
 *   - sync/enrich (outbox row → GraphOp[])
 *   - sync/merge (GraphOp[] → Cypher MERGE)
 *
 * 호출 흐름 (server bootstrap):
 *   1) `startGraphSyncWorker()` — mode 'off' 면 즉시 return (완전 dormant).
 *   2) setInterval(tick, 200ms) 등록.
 *   3) tick 마다: outbox SELECT(dead 제외) → row 단위 enrich→mergeOps → 실패 row 격리
 *      (attempts++/dead) → cursor 정밀 advance(미해결 실패 row 직전까지).
 *
 * 디자인 결정:
 *   - Bun setInterval 은 main loop tick — worker thread 분리는 추후 측정 후 결정.
 *   - 200ms 안에 끝나야 하는 batch 크기를 BATCH_LIMIT 로 제한 (500). 부하 시 자연스럽게
 *     lag 가 늘지만 main loop 는 봉쇄되지 않는다.
 *   - shutdown 시 `stopGraphSyncWorker()` — Electron before-quit 에서 호출.
 *   - 동시 tick 방지: in-flight 플래그.
 */

import type { Database } from 'bun:sqlite';
import { getOpenDatabase, logVerbose } from '@spyglass/storage';
import { getCircuitBreaker } from '../runtime/circuit-breaker';
import { getLadybugClient, getLadybugClientStatus, closeLadybugClient, LadybugUnavailableError } from '../client';
import { lowDiskReason } from '../runtime/checkpoint-files';
import { GRAPH_ENABLED } from '../runtime/enabled';
import { getGraphDbPath } from '../runtime/paths';
import { removeOlderMovedGraphs } from '../runtime/rebuild-files';
import { getSyncCursor, type SyncCursor } from './cursor';
import { enrichOutboxRow, type OutboxRow } from './enrich';
import { mergeOps } from './merge';

// =============================================================================
// 정책 상수
// =============================================================================

const TICK_INTERVAL_MS = 200;
const BATCH_LIMIT = 500;
/**
 * 한 outbox row 의 merge 가 이 횟수만큼 연속 실패하면 DLQ(dead=1) 로 격리한다
 * (consistency-hardening P1). 격리 후 cursor 가 그 row 를 통과해 HoL 블로킹이 풀린다.
 */
export const MAX_OUTBOX_ATTEMPTS = 5;
/**
 * outbox 를 이만큼 반영할 때마다 CHECKPOINT 한다 — 쓰기가 남긴 네이티브 메모리를 푼다(client.ts checkpoint 주석).
 * 한 tick 이 500행까지 읽으므로 tick 끝이 아니라 행마다 센다.
 */
export const CHECKPOINT_EVERY_ROWS = 500;
/**
 * CHECKPOINT 가 성공하지 못한 채 이만큼 반영하면 다음 batch 부터 동기화를 멈춘다 — 1,000행에 메모리가 약 200MB 씩 끝없이 오른다(실측).
 * 밀린 행은 SQLite outbox 에 남아 잃지 않고, CHECKPOINT 가 성공하면 이어서 반영한다.
 */
export const MAX_UNMERGED_ROWS = 2_000;
/** 멈춰 있는 동안 CHECKPOINT 를 다시 해 보는 간격. */
const PAUSED_CHECKPOINT_INTERVAL_MS = 60_000;

// =============================================================================
// 모듈 상태
// =============================================================================

let timer: ReturnType<typeof setInterval> | null = null;
let tickInFlight = false;
let totalProcessed = 0;
let lastError: unknown = null;
/** 마지막으로 cursor 가 실제 전진(processed>0)한 시각(epoch ms). 성공 tick 이 없으면 null. */
let lastSuccessAt: number | null = null;
/** 멈춰 있는 동안 CHECKPOINT 를 다시 해 볼 시각. */
let pausedCheckpointAt = 0;
/** 아직 그래프를 저절로 열 때가 아니다. */
let early = false;

// =============================================================================
// 외부 인터페이스
// =============================================================================

export interface SyncWorkerStatus {
  running: boolean;
  totalProcessed: number;
  cursor: number;
  lastError: string | null;
  circuitState: ReturnType<ReturnType<typeof getCircuitBreaker>['getState']>;
  /** DLQ(dead=1) 로 격리된 outbox row 수 — 누적 영구 실패 관측 지표 (P1). DB 를 읽지 못하면 null. */
  deadLetterCount: number | null;
  /**
   * 마지막으로 cursor 가 실제 전진(processed>0)한 시각(epoch ms). 성공 tick 이 없으면 null.
   * 운영자가 "지금 멈춘 건지, 원래 큐가 빈 건지"를 cursor 2회 비교 없이 1회 조회로 판단
   * (roadmap §02-5). 빈 큐 tick·전량 실패 tick 은 갱신하지 않는다 — idle ≠ success.
   */
  lastSuccessAt: number | null;
  /** 열 수 없던 그래프를 옮겨 두고 다시 만드는 중이면 진행률(0~99)과 옮겨 둔 폴더 이름. 아니면 null. */
  rebuild: { percent: number; movedTo: string } | null;
}

/**
 * tick 결과를 모듈 상태(totalProcessed/lastError/lastSuccessAt)에 반영하는 seam.
 * runOutboxTick 과 동일한 "주입으로 단위 테스트 가능" 철학 — now 주입으로 시계 결정론.
 * processed>0 이면 부분 성공(poison 혼재)이라도 시스템은 동작 중이므로 lastSuccessAt 갱신.
 */
export function applyTickResult(result: OutboxTickResult, now: number = Date.now()): void {
  totalProcessed += result.processed;
  lastError = result.error;
  if (result.processed > 0) lastSuccessAt = now;
}

/** 테스트 전용 — 모듈 상태 초기화. */
export function resetSyncWorkerStateForTests(): void {
  totalProcessed = 0;
  lastError = null;
  lastSuccessAt = null;
  pausedCheckpointAt = 0;
  early = false;
}

/**
 * 부팅 시점에 한 번 호출. 그래프를 쓰지 않는 서버(runtime/enabled.ts)면 아무것도 하지 않는다 — Ladybug 미설치/회로 OPEN
 * 같은 안전망은 tick/circuit-breaker 가 독립적으로 처리한다.
 *
 * ready 를 주면 true 로 끝날 때까지 그래프를 열지 않는다. 그 전에 화면이 열었으면 기다리지 않고 넣는다.
 */
export function startGraphSyncWorker(ready?: Promise<boolean>): void {
  if (!GRAPH_ENABLED || timer !== null) return; // 멱등.
  early = ready !== undefined;
  void ready?.then((may) => { if (may) early = false; });
  logVerbose(`[graph-sync] worker starting (tick=${TICK_INTERVAL_MS}ms)`);
  // load cursor 즉시 — tick 첫 호출 전에 file IO 끝내 두면 첫 응답이 빠르다.
  getSyncCursor().load();
  timer = setInterval(() => {
    // tick 자체에서 reject 가 일어나도 main loop 가 죽지 않도록 .catch 흡수.
    void tick().catch((err) => {
      lastError = err;
      console.warn(`[graph-sync] uncaught tick error: ${err}`);
    });
  }, TICK_INTERVAL_MS);
}

/** 새 tick 만 멈춘다. 그래프는 열어 둔다 — 서버를 끌 때는 SQLite 를 닫은 뒤 stopGraphSyncWorker 로 닫는다. 멱등. */
export function pauseGraphSyncWorker(): void {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

/**
 * server shutdown hook 에서 호출. 멱등.
 * 디스크가 모자라면 그래프를 닫지 않고 둔다 — 닫다가 프로세스가 죽으면 그 뒤의 종료 단계(SQLite 닫기 등)를 하지 못한다(lowDiskReason).
 *   합치지 못한 기록은 WAL 에 남아 다음에 열 때 다시 적용된다.
 */
export function stopGraphSyncWorker(): void {
  pauseGraphSyncWorker();
  const lowDisk = lowDiskReason(getGraphDbPath());
  if (lowDisk) {
    console.warn(`[graph-sync] graph left open while stopping: ${lowDisk}`);
    return;
  }
  closeLadybugClient();
}

/**
 * 관계 그래프 [다시 시작](설정 한 장 → POST /api/settings/graph-db/restart).
 *   - 열린 회로를 닫는다 — 쿨다운(1시간)을 기다리지 않는다.
 *   - 워커를 멈췄다 다시 돌린다 — 멈출 때 Ladybug 연결도 닫혀 다음 tick 이 새로 연다.
 *   - cursor 는 그대로 — 밀린 기록부터 이어서 반영한다(캐시 지우기와 다르다, index.ts resetSyncCursor 주석).
 *   - 마지막 오류는 지운다 — 다시 시작한 뒤의 실패만 보이게.
 * 진행 중이던 tick 은 끝까지 돈다(연결이 닫혀 실패하면 실패 1회로 기록될 뿐 — 회로를 바로 다시 열지는 않는다).
 *
 * 디스크가 모자라면 아무것도 하지 않고 refused 에 이유를 돌려준다(lowDiskReason).
 */
export function restartGraphSyncWorker(): SyncWorkerStatus & { refused: string | null } {
  const refused = lowDiskReason(getGraphDbPath());
  if (refused) return { ...getSyncWorkerStatus(), refused };
  getCircuitBreaker().forceClose('manual restart');
  lastError = null;
  stopGraphSyncWorker();
  startGraphSyncWorker();
  return { ...getSyncWorkerStatus(), refused: null };
}

/** 모니터링 / 진단용 status. */
export function getSyncWorkerStatus(): SyncWorkerStatus {
  return {
    running: timer !== null,
    totalProcessed,
    cursor: getSyncCursor().current,
    lastError:
      lastError === null
        ? null
        : lastError instanceof Error
        ? lastError.message
        : String(lastError),
    circuitState: getCircuitBreaker().getState(),
    deadLetterCount: readDeadLetterCount(),
    lastSuccessAt,
    rebuild: rebuildProgress(getSyncCursor()),
  };
}

/** export 는 테스트용. 다 채워야 끝난 것이므로 그 전에는 99 를 넘지 않는다. */
export function rebuildProgress(cursor: Pick<SyncCursor, 'current' | 'rebuild'>): SyncWorkerStatus['rebuild'] {
  const { rebuild } = cursor;
  if (!rebuild) return null;
  const { range } = rebuild;
  const done = range ? (cursor.current - range.from) / Math.max(1, range.target - range.from) : 0;
  return { percent: Math.min(99, Math.max(0, Math.floor(done * 100))), movedTo: rebuild.movedTo };
}

/**
 * 다시 만드는 중이면 범위를 적고, 다 채웠으면 끝내고 더 오래된 폴더를 지운다. export 는 테스트용.
 * 마지막 번호의 행이 격리됐거나 뒤 행에 합쳐졌으면 커서가 target 에 닿지 않으므로, 남은 행이 없어도 끝난 것으로 본다.
 */
export function trackRebuild(db: Database, cursor: SyncCursor, hasPending: boolean): void {
  const { rebuild } = cursor;
  if (!rebuild) return;
  if (!rebuild.range) {
    const { first, last } = db.query('SELECT MIN(id) AS first, MAX(id) AS last FROM kuzu_outbox').get() as { first: number | null; last: number | null };
    cursor.setRebuildRange({ from: (first ?? 1) - 1, target: last ?? 0 });
  }
  if (hasPending && cursor.current < (cursor.rebuild?.range?.target ?? Infinity)) return;
  cursor.finishRebuild();
  console.warn(`[graph-sync] the relationship graph was rebuilt. The unreadable files are kept in ${rebuild.movedTo}`);
  try {
    removeOlderMovedGraphs(getGraphDbPath());
  } catch (err) {
    console.warn(`[graph-sync] could not remove older unreadable graph files: ${err}`);
  }
}

// =============================================================================
// 본 tick
// =============================================================================

/** runOutboxTick 결과 — 모듈 상태(totalProcessed/lastError) 갱신용. */
export interface OutboxTickResult {
  /** cursor 가 실제로 통과(전진)한 row 수. */
  processed: number;
  /** 이번 tick 의 대표 에러(없으면 null). */
  error: unknown;
}

/** cursor / circuit-breaker 의존성 — 싱글톤 대신 주입받아 단위 테스트 가능하게. */
interface CursorLike {
  current: number;
  advance(id: number): void;
}
interface BreakerLike {
  recordSuccess(): void;
  recordFailure(error?: unknown): void;
}

/**
 * 한 tick 의 outbox 처리 본체 (deps 주입 — 테스트 가능).
 *
 * systemic(시스템 장애) vs poison(진짜 독성 row) 구분 (consistency-hardening P1 보강):
 *   - **Phase 1** — batch 의 각 row 를 enrich→merge 하고 성공/실패만 *수집*한다(이 단계에선
 *     attempts/dead 같은 DLQ 부수효과를 만들지 않는다).
 *   - **Phase 2a — 전량 실패(anySuccess=false)**: Ladybug 연결 단절 등 *시스템 장애*로 간주.
 *     attempts/dead 를 건드리지 않고(=일시 장애에 멀쩡한 row 가 대량 오격리되는 것을 방지)
 *     cursor 를 동결한 채 회로 failure 만 보고한다 → 장애 복구 후 batch 전체 재시도.
 *   - **Phase 2b — 1건 이상 성공(시스템 healthy)**: 실패한 row 는 *시스템이 정상인데도* 실패한
 *     것이므로 진짜 독성으로 확정 → recordOutboxFailure 로 attempts++/dead 격리한다. cursor 는
 *     미해결(dead 아님) 최저 실패 row 직전까지 전진(HoL 은 그 row 에만 국한, ≤MAX tick),
 *     회로는 success 로 보고(독성 1개 때문에 회로를 열지 않음).
 *
 *   Ladybug 트랜잭션은 no-op(롤백 없음)이라 부분 적용이 원래 모델 — 모든 op 가 idempotent
 *   MERGE 라 재시도/부분적용 모두 데이터 손상 0.
 */
export async function runOutboxTick(
  db: Database,
  client: import('../client').LadybugClient,
  cursor: CursorLike,
  breaker: BreakerLike,
): Promise<OutboxTickResult> {
  const startCursor = cursor.current;
  const batch = readOutboxBatch(db, startCursor, BATCH_LIMIT);
  if (batch.length === 0) return { processed: 0, error: null };
  if (!(await canMergeMore(client))) {
    return { processed: 0, error: new Error(`graph sync paused — ${client.unmergedRows} rows without a successful checkpoint`) };
  }

  // Phase 1 — merge 시도, 결과만 수집(DLQ 부수효과 없음).
  const outcomes: Array<{ row: OutboxRow; error: unknown }> = [];
  let anySuccess = false;
  let firstFailureError: unknown = null;
  for (const row of batch) {
    let rowError: unknown = null;
    try {
      const ops = enrichOutboxRow(row, db);
      const { failed } = await mergeOps(client, ops);
      if (failed.length > 0) rowError = failed[0].error;
    } catch (err) {
      // enrich 자체 throw 도 row 실패로 취급(거의 없음, 방어적).
      rowError = err;
    }
    // 그래프 파일에 쓰지 못했으면 이 행도 뒤의 행도 행 탓이 아니다. 실패로 세지 않고, 다시 연 그래프에서 이어 간다.
    if (client.writeFailed) {
      firstFailureError ??= rowError;
      break;
    }
    outcomes.push({ row, error: rowError });
    if (rowError === null) anySuccess = true;
    else if (firstFailureError === null) firstFailureError = rowError;

    // 실패하면 다음 차례(500행 뒤)에 다시 한다. 행마다 되풀이하지 않는다.
    if (++client.unmergedRows % CHECKPOINT_EVERY_ROWS === 0) await client.checkpoint();
  }

  // Phase 2a — 전량 실패 = 시스템 장애. DLQ/cursor 손대지 않고 회로만 보고 → 재시도.
  if (!anySuccess) {
    if (firstFailureError !== null && !(firstFailureError instanceof LadybugUnavailableError)) {
      breaker.recordFailure(firstFailureError);
    }
    return { processed: 0, error: firstFailureError };
  }

  // Phase 2b — 시스템 healthy. 실패 row 는 진짜 독성 → DLQ + cursor 정밀 전진.
  let advanceTo = cursor.current;
  let blocked = false;
  let processed = 0;
  for (const { row, error } of outcomes) {
    if (error === null) {
      if (!blocked) {
        advanceTo = row.id;
        processed++;
      }
      continue;
    }
    const becameDead = recordOutboxFailure(db, row.id, error);
    if (becameDead && !blocked) {
      // DLQ 격리됨 — cursor 가 통과해도 안전(이후 readOutboxBatch 가 제외).
      advanceTo = row.id;
      processed++;
    } else if (!becameDead) {
      // 재시도 여지 있음 — 이 row 직전에서 cursor 동결.
      blocked = true;
    }
  }
  // 도중에 그래프를 다시 열며 커서를 되돌렸으면(rewindToCheckpoint) 그 자리에 둔다.
  if (cursor.current === startCursor && advanceTo > startCursor) cursor.advance(advanceTo);
  // 쓰기 실패로 끊긴 batch 는 성공이 아니다. 성공으로 세면 client 가 센 연속 실패가 지워져, 다시 열기를 오래 되풀이한다.
  if (!client.writeFailed) breaker.recordSuccess();
  return { processed, error: firstFailureError };
}

/** 더 반영해도 되는지. 한도에 닿았으면 간격마다 CHECKPOINT 를 다시 해 보고, 성공해야 이어 간다. */
async function canMergeMore(client: import('../client').LadybugClient): Promise<boolean> {
  if (client.unmergedRows < MAX_UNMERGED_ROWS) return true;
  const now = Date.now();
  if (now < pausedCheckpointAt) return false;
  pausedCheckpointAt = now + PAUSED_CHECKPOINT_INTERVAL_MS;
  return client.checkpoint();
}

/**
 * 200ms 주기 호출 래퍼 — 싱글톤(breaker/db/cursor/client)을 묶어 runOutboxTick 에 위임.
 * 회로 OPEN 이면 skip, client 미준비면 cursor 동결 후 return. 동시 tick 방지.
 */
async function tick(): Promise<void> {
  if (tickInFlight) return; // 동시 tick 방지.
  if (early && getLadybugClientStatus().state === 'idle') return;
  tickInFlight = true;
  try {
    const breaker = getCircuitBreaker();
    if (!breaker.allowsTraffic()) return; // OPEN — 조용히 skip.

    const db = getOpenDatabase()?.getDb();
    if (!db) return;
    const cursor = getSyncCursor();
    // 빈 큐 빠른 체크 — 큐가 비었으면 native client init(dlopen) 자체를 회피.
    const hasPending = readOutboxBatch(db, cursor.current, 1).length > 0;
    trackRebuild(db, cursor, hasPending);
    if (!hasPending) return;

    // Ladybug ready 보장 — 첫 tick 에서만 native dlopen + DDL apply.
    let client: import('../client').LadybugClient | null = null;
    try {
      client = await getLadybugClient();
    } catch (err) {
      // connect 실패는 이미 client.ts 가 회로 보고 — worker 는 cursor 미진행 + return.
      lastError = err;
      return;
    }
    if (!client) return; // TS narrowing 보조 — 위 catch 가 return 했으므로 사실상 unreachable.

    const result = await runOutboxTick(db, client, cursor, breaker);
    applyTickResult(result);
  } finally {
    tickInFlight = false;
  }
}

// =============================================================================
// SQLite outbox SELECT — 본 모듈만의 책임 (다른 곳에서 outbox 컬럼 모름)
// =============================================================================

// export: DLQ 동작(dead 전이·제외)을 단위 테스트로 검증하기 위해 노출 (worker tick 자체는
// 싱글톤 의존이 많아 직접 테스트가 어렵다 — 본 두 헬퍼가 cursor 전진 정합성의 핵심 primitive).
export function readOutboxBatch(db: Database, afterId: number, limit: number): OutboxRow[] {
  // dead=1 (DLQ 격리) 행은 영구 skip — 부분 인덱스 idx_kuzu_outbox_live(dead=0) 사용.
  // 같은 이벤트의 행이 뒤에 또 있으면 건너뛴다. enrich 는 SQLite 의 지금 값을 읽어 두 행의 결과가 같다 — 밀린 것을 다시 넣을 때 열에 넷이 겹친다.
  const stmt = db.prepare(
    `SELECT id, source, event_id, op, ts
       FROM kuzu_outbox AS o
      WHERE id > ? AND dead = 0
        AND NOT EXISTS (
          SELECT 1 FROM kuzu_outbox AS later
           WHERE later.source = o.source AND later.event_id = o.event_id AND later.id > o.id AND later.dead = 0
        )
      ORDER BY id ASC
      LIMIT ?`,
  );
  return stmt.all(afterId, limit) as OutboxRow[];
}

/**
 * outbox row 의 merge 실패 기록 — attempts++/last_error 갱신, MAX 도달 시 dead=1.
 * @returns 이번 호출로 dead=1 (DLQ 격리) 가 됐으면 true.
 */
export function recordOutboxFailure(db: Database, id: number, error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  db.prepare(
    `UPDATE kuzu_outbox
        SET attempts   = attempts + 1,
            last_error = ?,
            dead       = CASE WHEN attempts + 1 >= ? THEN 1 ELSE 0 END
      WHERE id = ?`,
  ).run(msg.slice(0, 500), MAX_OUTBOX_ATTEMPTS, id);
  const row = db
    .prepare(`SELECT dead FROM kuzu_outbox WHERE id = ?`)
    .get(id) as { dead: number } | undefined;
  return row?.dead === 1;
}

/** DLQ(dead=1) 격리된 outbox row 수. status 노출용. DB 가 열려 있지 않으면 열지 않고 null. */
function readDeadLetterCount(): number | null {
  try {
    const db = getOpenDatabase()?.getDb();
    if (!db) return null;
    const row = db
      .prepare(`SELECT COUNT(*) AS c FROM kuzu_outbox WHERE dead = 1`)
      .get() as { c: number } | undefined;
    return row?.c ?? 0;
  } catch {
    return null;
  }
}

// =============================================================================
// DLQ 복구 경로 (R1) — 운영자 명시 호출 전용
// =============================================================================

/**
 * DLQ(dead=1) row 를 dead=0, attempts=0, last_error=NULL 로 reset 해 다음 tick 에서
 * 재처리되도록 한다.
 *
 * **운영자 명시 호출 전용** — 자동 스케줄러/타이머에 연결하지 말 것.
 * 독성 row 가 같은 원인으로 즉시 재격리되는 루프를 방지하기 위해, reset 은 반드시
 * 운영자가 원인을 확인하고 수동으로 호출해야 한다.
 *
 * **cold rebuild 로는 복구 불가** — `throwAwayAndRebuild` 가 제거됐으므로 이 함수가
 * dead=1 row 를 복구할 수 있는 유일한 경로다. SQLite SSoT(requests/sessions) 에
 * 원천이 남아 있으므로 재처리 시 idempotent MERGE 로 데이터 손상 0.
 *
 * @param db  SQLite Database 인스턴스.
 * @param ids 복구할 row id 목록. 생략 시 dead=1 전체 복구.
 * @returns   실제로 변경된 행 수.
 */
export function resurrectDeadLetters(db: Database, ids?: number[]): number {
  if (ids !== undefined && ids.length === 0) return 0;

  if (ids !== undefined) {
    const placeholders = ids.map(() => '?').join(', ');
    // bun:sqlite SQLQueryBindings 타입 — number[] 는 허용되나 spread 시 타입 좁힘 필요.
    db.prepare(
      `UPDATE kuzu_outbox
          SET dead = 0, attempts = 0, last_error = NULL
        WHERE dead = 1 AND id IN (${placeholders})`,
    ).run(...(ids as Parameters<ReturnType<Database['prepare']>['run']>));
  } else {
    db.prepare(
      `UPDATE kuzu_outbox
          SET dead = 0, attempts = 0, last_error = NULL
        WHERE dead = 1`,
    ).run();
  }

  // bun:sqlite 의 Database.run() 은 변경 행 수를 직접 반환하지 않으므로 changes 를 조회.
  const result = db.prepare('SELECT changes() AS c').get() as { c: number } | undefined;
  return result?.c ?? 0;
}

/** readDeadLetters 반환 행 타입. */
export interface DeadLetterRow {
  id: number;
  source: string;
  event_id: string;
  attempts: number;
  last_error: string | null;
  ts: number;
}

/**
 * DLQ(dead=1) 격리된 outbox row 목록 조회 — 운영 진단/status 용.
 *
 * @param db    SQLite Database 인스턴스.
 * @param limit 최대 반환 행 수.
 * @returns     dead=1 row 목록 (id ASC).
 */
export function readDeadLetters(db: Database, limit: number): DeadLetterRow[] {
  return db
    .prepare(
      `SELECT id, source, event_id, attempts, last_error, ts
         FROM kuzu_outbox
        WHERE dead = 1
        ORDER BY id ASC
        LIMIT ?`,
    )
    .all(limit) as DeadLetterRow[];
}
