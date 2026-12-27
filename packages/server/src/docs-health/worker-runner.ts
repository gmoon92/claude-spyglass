/**
 * docs-health/worker-runner.ts — 문서 건강 계산을 Bun Worker 로 돌리는 실행기 (5.0.0)
 *
 * runtime/lifecycle.ts 가 서버 시작 때 hit-rate/service setDocsHealthRunner 로 넣는다. 그 뒤 /api/docs-health·예열은
 * 계산을 Worker 에 맡기고 바로 돌아온다(계산 중 202, 만료 값은 stale — hit-rate/service getDocsHealthState).
 *
 * 실패 처리: Worker 를 만들지 못하거나, 계산 중 죽거나, 시간을 넘기면 걸린 계산을 실패로 돌리고 Worker 를 버린다.
 *   메인 스레드에서 대신 계산하지 않는다 — 30일 계산 하나가 모든 세션의 프록시를 50초 넘게 멈춘다.
 *   간격(5초에서 시작해 실패할 때마다 두 배, 최대 5분)이 지난 뒤 온 요청이 새 Worker 를 띄운다. 그 전에는 isUsable() 이 false 다.
 * 배포: `bun build --compile` 단일 실행 파일에서는 compute-worker.ts 를 추가 진입점으로 넣어야 한다
 *   (scripts/build-release-tarball.sh, packages/desktop build:server-bin).
 */
import { DOCS_HEALTH_COMPUTE_TIMEOUT_MS } from '@spyglass/types';
import type { MeasureQuery, TurnHitSummaryRow } from '@spyglass/storage';
import type { MeasureOp } from '../hub-measure/service';
import type { DocsHealthRange, DocsHealthResult, DocsHealthRunner } from '../hit-rate/service';

/** 다시 띄우기 간격 — 한 번의 실패는 곧 회복하고, 계속 실패하면 요청마다 띄우지 않는다. */
const RESPAWN_MIN_MS = 5_000;
const RESPAWN_MAX_MS = 5 * 60_000;

/**
 * Worker 진입 파일. 컴파일된 단일 실행 파일(/$bunfs 가상 경로)에서는 컴파일 루트(진입점 폴더 packages/server/src) 기준
 * 문자열 경로로만 찾는다 — URL 로 만든 /$bunfs/root/... 경로는 못 찾는다(Bun 1.3 실측). 빌드가 이 파일을 추가 진입점으로
 * 넣어야 한다. 소스 실행은 이 파일 기준 URL(문자열 상대 경로는 작업 폴더 기준이라 서버를 다른 폴더에서 띄우면 못 찾는다).
 */
const WORKER_SPEC = import.meta.dir.startsWith('/$bunfs')
  ? './docs-health/compute-worker.ts'
  : new URL('./compute-worker.ts', import.meta.url).href;

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export interface WorkerRunner extends DocsHealthRunner {
  /** Worker 를 끝낸다(서버 정지). */
  stop(): void;
}

/** Worker 실행기. 첫 Worker 를 바로 띄운다 — 띄우지 못해도 실행기는 남아 다음 요청 때 다시 띄운다. */
export function createWorkerRunner(dbPath: string): WorkerRunner {
  let worker: Worker | null = null;
  let seq = 0;
  let stopped = false;
  /** 마지막 성공 뒤 이어진 실패 수 — 다시 띄우기 간격을 정한다. */
  let failures = 0;
  let retryAt = 0;
  /** 지금 Worker 에 맡긴 계산. Worker 를 버리면 모두 실패로 끝난다. */
  const pending = new Map<number, Pending>();

  const failAll = (message: string): void => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(message));
    }
    pending.clear();
  };
  const noteFailure = (message: string): void => {
    const waitMs = Math.min(RESPAWN_MAX_MS, RESPAWN_MIN_MS * 2 ** failures++);
    retryAt = Date.now() + waitMs;
    console.warn(`[Server] docs-health worker failed — next start in ${waitMs / 1000}s: ${message}`);
  };
  const lose = (w: Worker, message: string): void => {
    if (worker !== w) return; // 이미 버린 Worker 의 늦은 이벤트
    worker = null;
    w.terminate();
    noteFailure(message);
    failAll(message);
  };
  const spawn = (): Worker => {
    let w: Worker;
    try {
      w = new Worker(WORKER_SPEC);
    } catch (err) {
      noteFailure(err instanceof Error ? err.message : String(err));
      throw err;
    }
    w.onmessage = (event: MessageEvent<{ id: number; ok: boolean; value?: unknown; error?: string }>) => {
      const p = pending.get(event.data.id);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(event.data.id);
      failures = 0;
      if (event.data.ok && event.data.value !== undefined) p.resolve(event.data.value);
      else p.reject(new Error(event.data.error ?? 'docs-health worker failed'));
    };
    w.onerror = (event: ErrorEvent) => lose(w, `docs-health worker error: ${event.message}`);
    // 오류 이벤트 없이 끝나는 경우(process.exit 등) — 듣지 않으면 걸린 계산이 시간 제한까지 매달린다.
    w.addEventListener('close', () => lose(w, 'docs-health worker exited'));
    // Worker 가 서버 종료를 막지 않게.
    (w as unknown as { unref?: () => void }).unref?.();
    worker = w;
    return w;
  };
  const isUsable = (): boolean => !stopped && (worker !== null || Date.now() >= retryAt);

  try {
    spawn();
  } catch {
    // noteFailure 가 남겼다 — 간격이 지난 뒤 첫 요청이 다시 띄운다.
  }

  const send = <T>(op: 'docs-health' | 'turn-hits' | MeasureOp, range: DocsHealthRange | MeasureQuery, now: number): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (!isUsable()) {
        reject(new Error('docs-health worker is not running'));
        return;
      }
      const w = worker ?? spawn(); // 띄우다 던지면 이 Promise 의 실패가 된다
      const id = ++seq;
      const timer = setTimeout(() => lose(w, `docs-health worker timed out after ${DOCS_HEALTH_COMPUTE_TIMEOUT_MS}ms`), DOCS_HEALTH_COMPUTE_TIMEOUT_MS);
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      w.postMessage({ id, op, dbPath, range, now });
    });

  return {
    isUsable,
    compute: (range, now) => send<DocsHealthResult>('docs-health', range, now),
    computeTurnHits: (range, now) => send<TurnHitSummaryRow[]>('turn-hits', range, now),
    measure: (op, query) => send(op, query, query.to),
    stop(): void {
      stopped = true;
      failAll('docs-health worker stopped');
      // terminate 대신 닫기 메시지 — Bun 1.3.12 는 모듈(125개)을 불러오는 중인 Worker 를 terminate 하면
      //   프로세스째 segfault 로 죽는다(띄운 직후 내리는 server.test 20회 중 5회). 메시지는 Worker 가 초기화를
      //   마친 뒤에야 처리되므로 그 사이에 끊기지 않는다. 계산 중이면 그 계산이 끝난 뒤 끝난다(unref 라 종료를 막지 않는다).
      worker?.postMessage({ type: 'close' });
      worker = null;
    },
  };
}
