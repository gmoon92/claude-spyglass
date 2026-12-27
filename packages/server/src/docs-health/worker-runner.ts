/**
 * docs-health/worker-runner.ts — 문서 건강 계산을 Bun Worker 로 돌리는 실행기 (5.0.0)
 *
 * runtime/lifecycle.ts 가 서버 시작 때 hit-rate/service setDocsHealthRunner 로 넣는다. 그 뒤 /api/docs-health·예열은
 * 계산을 Worker 에 맡기고 바로 돌아온다(계산 중 202, 만료 값은 stale — hit-rate/service getDocsHealthState).
 *
 * 실패 처리: Worker 를 만들지 못하면 null(호출처는 동기 계산 그대로). 계산이 시간 초과(60초)거나 Worker 가 죽으면
 *   걸린 계산을 실패로 돌리고 Worker 를 버린다 — 다음 계산이 새 Worker 를 띄운다.
 * 배포: `bun build --compile` 단일 실행 파일에서는 compute-worker.ts 를 추가 진입점으로 넣어야 한다
 *   (scripts/build-release-tarball.sh, packages/desktop build:server-bin).
 */
import type { MeasureQuery, TurnHitSummaryRow } from '@spyglass/storage';
import type { MeasureOp } from '../hub-measure/service';
import type { DocsHealthRange, DocsHealthResult, DocsHealthRunner } from '../hit-rate/service';

const COMPUTE_TIMEOUT_MS = 60_000;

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

/** Worker 실행기. Worker 를 만들 수 없는 환경이면 null. */
export function createWorkerRunner(dbPath: string): WorkerRunner | null {
  let worker: Worker | null = null;
  let seq = 0;
  /** 한 번이라도 계산을 돌려받았나 — 그 전에 Worker 가 오류를 내면 이 환경에서는 못 쓰는 것으로 본다. */
  let everSucceeded = false;
  let usable = true;
  const pending = new Map<number, Pending>();

  const failAll = (message: string): void => {
    for (const [id, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(message));
      pending.delete(id);
    }
  };
  const drop = (): void => {
    worker?.terminate();
    worker = null;
  };
  const spawn = (): Worker => {
    const w = new Worker(WORKER_SPEC);
    w.onmessage = (event: MessageEvent<{ id: number; ok: boolean; value?: unknown; error?: string }>) => {
      const p = pending.get(event.data.id);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(event.data.id);
      everSucceeded = true;
      if (event.data.ok && event.data.value !== undefined) p.resolve(event.data.value);
      else p.reject(new Error(event.data.error ?? 'docs-health worker failed'));
    };
    w.onerror = (event: ErrorEvent) => {
      // 첫 계산 전에 죽으면(진입 파일을 못 찾는 빌드 등) 못 쓰는 환경 — 호출처가 동기 계산으로 돌아간다.
      if (!everSucceeded && usable) {
        usable = false;
        console.warn(`[Server] docs-health worker unusable — computing on the main thread: ${event.message}`);
      }
      failAll(`docs-health worker error: ${event.message}`);
      drop();
    };
    // Worker 가 서버 종료를 막지 않게.
    (w as unknown as { unref?: () => void }).unref?.();
    return w;
  };

  try {
    worker = spawn();
  } catch {
    return null;
  }

  const send = <T>(op: 'docs-health' | 'turn-hits' | MeasureOp, range: DocsHealthRange | MeasureQuery, now: number): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      let w: Worker;
      try {
        w = worker ?? (worker = spawn());
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`docs-health worker timed out after ${COMPUTE_TIMEOUT_MS}ms`));
        // 멈춘 Worker 는 버린다 — 다음 계산이 새로 띄운다.
        failAll('docs-health worker restarted after timeout');
        drop();
      }, COMPUTE_TIMEOUT_MS);
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      w.postMessage({ id, op, dbPath, range, now });
    });

  return {
    isUsable: () => usable,
    compute: (range, now) => send<DocsHealthResult>('docs-health', range, now),
    computeTurnHits: (range, now) => send<TurnHitSummaryRow[]>('turn-hits', range, now),
    measure: (op, query) => send(op, query, query.to),
    stop(): void {
      failAll('docs-health worker stopped');
      // terminate 대신 닫기 메시지 — Bun 1.3.12 는 모듈(125개)을 불러오는 중인 Worker 를 terminate 하면
      //   프로세스째 segfault 로 죽는다(띄운 직후 내리는 server.test 20회 중 5회). 메시지는 Worker 가 초기화를
      //   마친 뒤에야 처리되므로 그 사이에 끊기지 않는다. 계산 중이면 그 계산이 끝난 뒤 끝난다(unref 라 종료를 막지 않는다).
      worker?.postMessage({ type: 'close' });
      worker = null;
    },
  };
}
