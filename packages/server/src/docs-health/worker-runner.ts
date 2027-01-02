/**
 * docs-health/worker-runner.ts — 문서 건강 계산을 Bun Worker 로 돌리는 실행기 (5.0.0)
 *
 * runtime/lifecycle.ts 가 서버 시작 때 hit-rate/service setDocsHealthRunner 로 넣는다. 그 뒤 /api/docs-health·예열은
 * 계산을 Worker 에 맡기고 바로 돌아온다(계산 중 202, 만료 값은 stale — hit-rate/service getDocsHealthState).
 *
 * 띄우기: 코드는 runtime/worker-code 가 한 번 묶어 둔 것을 쓴다. Worker 가 { ready: true } 를 보낸 뒤에 계산을 맡긴다.
 * 실패 처리: 띄우지 못하거나, 계산 중 죽거나, 시간을 넘기면 걸린 계산을 실패로 돌리고 Worker 를 버린다.
 *   Worker 는 맡긴 순서대로 하나씩 계산하므로 제한 시간은 맨 앞 계산에만, 그 앞 계산이 끝난 때부터 잰다.
 *   계산이 나아가고 있으면({ progress: true }) 처음부터 다시 잰다 — 끊으면 읽어 둔 것이 모두 사라져 다음 계산이 처음부터 다시 한다.
 *   시간을 넘긴 종류의 계산은 다음 제한을 두 배로 준다 — 새 Worker 는 읽어 둔 것 없이 처음부터 하므로,
 *   같은 제한이면 오래 걸리는 계산은 되풀이해도 끝나지 않는다.
 *   메인 스레드에서 대신 계산하지 않는다 — 30일 계산 하나가 모든 세션의 프록시를 50초 넘게 멈춘다.
 *   간격(5초에서 시작해 실패할 때마다 두 배, 계산 실패는 최대 5분·띄우기 실패는 최대 30초)이 지난 뒤 온 요청이 새 Worker 를
 *   띄운다. 그 전에는 isUsable() 이 false 다.
 * 배포: `bun build --compile` 단일 실행 파일에서는 compute-worker.ts 를 추가 진입점으로 넣어야 한다
 *   (scripts/build-release-tarball.sh, packages/desktop build:server-bin).
 */
import { join } from 'node:path';
import { DOCS_HEALTH_COMPUTE_TIMEOUT_MS } from '@spyglass/types';
import type { MeasureQuery } from '@spyglass/storage';
import type { MeasureOp } from '../hub-measure/service';
import { workerCodeUrl } from '../runtime/worker-code';
import type { DocsHealthRange, DocsHealthResult, DocsHealthRunner, TurnHits } from '../hit-rate/service';
import type { SessionMissesData } from '../hit-rate/session-misses';
import type { DocProjectsData, ProjectMisses } from './doc-projects';
import type { TrimDocs, TrimDocsInput, TrimFatesInput } from '../trim/docs';
import type { Fate } from '../trim/seen';

/** 다시 띄우기 간격 — 한 번의 실패는 곧 회복하고, 계속 실패하면 요청마다 띄우지 않는다. */
const RESPAWN_MIN_MS = 5_000;
const RESPAWN_MAX_MS = 5 * 60_000;
/** 띄우기 실패(파일 열기 거부 등)는 계산과 상관없고 곧 풀리므로 짧게만 쉰다. */
const RESTART_MAX_MS = 30_000;
/** 띄우기 제한 — 코드를 묶는 시간과 Worker 가 불러오는 시간. */
const START_TIMEOUT_MS = 45_000;
/** 제한 시간을 늘리는 상한(배). */
const LIMIT_MAX_FACTOR = 2;

/**
 * Worker 코드. 컴파일된 단일 실행 파일(/$bunfs 가상 경로)에서는 컴파일 루트(진입점 폴더 packages/server/src) 기준
 * 문자열 경로로만 찾는다 — URL 로 만든 /$bunfs/root/... 경로는 못 찾는다(Bun 1.3 실측). 빌드가 이 파일을 추가 진입점으로
 * 넣어야 한다. 소스 실행은 묶어 둔 코드를 쓴다.
 */
const workerSpec = async (): Promise<string> =>
  import.meta.dir.startsWith('/$bunfs') ? './docs-health/compute-worker.ts' : workerCodeUrl(join(import.meta.dir, 'compute-worker.ts'));

type Pending = { op: string; message: object; resolve: (v: unknown) => void; reject: (e: Error) => void };

export interface WorkerRunner extends DocsHealthRunner {
  /** Worker 를 끝낸다(서버 정지). */
  stop(): void;
}

/** Worker 실행기. 첫 Worker 를 바로 띄우기 시작한다 — 띄우지 못해도 실행기는 남아 다음 요청 때 다시 띄운다. */
export function createWorkerRunner(dbPath: string): WorkerRunner {
  let worker: Worker | null = null;
  /** worker 가 코드를 다 불러와 계산을 받을 수 있는가. */
  let ready = false;
  /** 지금 하는 띄우기의 표지. 버린 띄우기가 늦게 끝나면 표지가 달라 쓰지 않는다. */
  let starting: object | null = null;
  let seq = 0;
  let stopped = false;
  /** 마지막 성공 뒤 이어진 실패 수 — 다시 띄우기 간격을 정한다. */
  let failures = 0;
  let startFailures = 0;
  let retryAt = 0;
  /** 계산 종류 → 이어서 시간을 넘긴 횟수. */
  const timeouts = new Map<string, number>();
  /** 맡긴 계산(맡긴 순서 = 계산 순서). Worker 를 버리면 모두 실패로 끝난다. */
  const pending = new Map<number, Pending>();
  /** 띄우는 중에는 띄우기의, 그 뒤에는 맨 앞 계산의 제한 시간. 뒤에 선 계산은 자기 차례가 올 때까지 재지 않는다. */
  let limit: ReturnType<typeof setTimeout> | undefined;

  const failAll = (message: string): void => {
    clearTimeout(limit);
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
  };
  /** Worker(또는 띄우기)를 버리고 다음에 띄울 때를 정한다. */
  const lose = (message: string): void => {
    const waitMs = ready
      ? Math.min(RESPAWN_MAX_MS, RESPAWN_MIN_MS * 2 ** failures++)
      : Math.min(RESTART_MAX_MS, RESPAWN_MIN_MS * 2 ** startFailures++);
    retryAt = Date.now() + waitMs;
    console.warn(`[Server] docs-health worker ${ready ? 'failed' : 'did not start'} — next start in ${waitMs / 1000}s: ${message}`);
    // 불러오는 중인 Worker 는 terminate 하지 않는다(까닭은 stop). 아직 맡긴 계산이 없어 다 불러오면 바로 닫힌다.
    if (ready) worker?.terminate();
    else worker?.postMessage({ type: 'close' });
    worker = null;
    starting = null;
    ready = false;
    failAll(message);
  };
  /** 맨 앞 계산이 바뀌거나 나아갈 때마다 제한 시간을 처음부터 잰다. */
  const watchFirst = (): void => {
    clearTimeout(limit);
    const first = pending.values().next().value;
    if (!first) return;
    const over = timeouts.get(first.op) ?? 0;
    const ms = DOCS_HEALTH_COMPUTE_TIMEOUT_MS * Math.min(LIMIT_MAX_FACTOR, 2 ** over);
    limit = setTimeout(() => {
      timeouts.set(first.op, over + 1);
      lose(`docs-health worker timed out after ${ms}ms (${first.op})`);
    }, ms);
  };
  const attach = (w: Worker): void => {
    worker = w;
    w.onmessage = (event: MessageEvent<{ ready: true } | { progress: true } | { id: number; ok: boolean; value?: unknown; error?: string }>) => {
      if (worker !== w) return; // 이미 버린 Worker 의 늦은 이벤트
      const m = event.data;
      if ('ready' in m) {
        ready = true;
        starting = null;
        startFailures = 0;
        for (const p of pending.values()) w.postMessage(p.message);
        watchFirst();
        return;
      }
      if ('progress' in m) {
        watchFirst();
        return;
      }
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      watchFirst();
      failures = 0;
      timeouts.delete(p.op);
      if (m.ok && m.value !== undefined) p.resolve(m.value);
      else p.reject(new Error(m.error ?? 'docs-health worker failed'));
    };
    w.onerror = (event: ErrorEvent) => { if (worker === w) lose(`docs-health worker error: ${event.message}`); };
    // 오류 이벤트 없이 끝나는 경우(process.exit 등) — 듣지 않으면 걸린 계산이 시간 제한까지 매달린다.
    w.addEventListener('close', () => { if (worker === w) lose('docs-health worker exited'); });
    // Worker 가 서버 종료를 막지 않게.
    (w as unknown as { unref?: () => void }).unref?.();
  };
  const start = (): void => {
    const mine = {};
    starting = mine;
    clearTimeout(limit);
    limit = setTimeout(() => lose(`docs-health worker did not start within ${START_TIMEOUT_MS}ms`), START_TIMEOUT_MS);
    limit.unref?.();
    workerSpec()
      .then((spec) => { if (starting === mine) attach(new Worker(spec)); })
      .catch((err: unknown) => { if (starting === mine) lose(err instanceof Error ? err.message : String(err)); });
  };
  const isUsable = (): boolean => !stopped && (worker !== null || starting !== null || Date.now() >= retryAt);

  start();

  const send = <T>(op: 'docs-health' | 'turn-hits' | 'session-misses' | 'doc-projects' | 'trim' | 'trim-fates' | MeasureOp, range: DocsHealthRange | TrimDocsInput | TrimFatesInput | (DocsHealthRange & { docId: number; misses: ProjectMisses }) | MeasureQuery, now: number): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (!isUsable()) {
        reject(new Error('docs-health worker is not running'));
        return;
      }
      const id = ++seq;
      const message = { id, op, dbPath, range, now };
      pending.set(id, { op, message, resolve: resolve as (v: unknown) => void, reject });
      if (ready) {
        worker!.postMessage(message);
        if (pending.size === 1) watchFirst();
      } else if (!starting) start();
    });

  return {
    isUsable,
    compute: (range, now) => send<DocsHealthResult>('docs-health', range, now),
    computeTurnHits: (range, now) => send<TurnHits>('turn-hits', range, now),
    measure: (op, query) => send(op, query, query.to),
    sessionMisses: (session, now) => send<SessionMissesData>('session-misses', { from: 0, to: now, session }, now),
    docProjects: (docId, range, misses, now) => send<DocProjectsData>('doc-projects', { ...range, docId, misses }, now),
    trimDocs: (input, now) => send<TrimDocs>('trim', input, now),
    trimFates: (input, now) => send<Record<string, Fate>>('trim-fates', input, now),
    stop(): void {
      stopped = true;
      starting = null;
      failAll('docs-health worker stopped');
      // terminate 대신 닫기 메시지 — Bun 1.3.12 는 모듈(125개)을 불러오는 중인 Worker 를 terminate 하면
      //   프로세스째 segfault 로 죽는다(띄운 직후 내리는 server.test 20회 중 5회). 메시지는 Worker 가 초기화를
      //   마친 뒤에야 처리되므로 그 사이에 끊기지 않는다. 계산 중이면 그 계산이 끝난 뒤 끝난다(unref 라 종료를 막지 않는다).
      worker?.postMessage({ type: 'close' });
      worker = null;
    },
  };
}
