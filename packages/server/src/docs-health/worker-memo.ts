/**
 * docs-health/worker-memo.ts — 문서 건강 Worker 에만 맡기는 짧은 계산의 상태(결과 메모·계산 중·지난 값·실패).
 *
 * 규칙 파일 수백 개를 열거나 큰 표를 훑는 계산을 메인 스레드에서 하면 그동안 서버가 멈춘다. 그래서 Worker 가 바쁘거나 실패해도
 * 여기서 대신 계산하지 않는다. 응답 방식은 문서 건강 본 계산(hit-rate/service getDocsHealthState)과 같다.
 *
 * 외부 노출: createWorkerMemo, WorkerState, WORKER_MEMO_MS
 * 호출자: hit-rate/session-misses.ts(세션 턴별 놓침), docs-health/doc-projects.ts(프로젝트 비교) — 응답은 routes/_shared workerStateResponse.
 */
import { logVerbose } from '@spyglass/storage';
import { activeDocsHealthRunner, unreadRetryMs, type DocsHealthRunner } from '../hit-rate/service';

/** 결과 메모 수명 — 화면은 같은 것을 짧은 간격으로 다시 읽는다(큰 세션 놓침 판정 250~340ms, 5.2 운영 사본 실측). */
export const WORKER_MEMO_MS = 5_000;
/** 계산 중·지난 값일 때 다시 읽을 간격. 메모 수명보다 짧아야 끝난 값을 신선할 때 받는다. */
const RETRY_AFTER_MS = 1_000;
/**
 * 읽지 못한 규칙이 있는 값을 다시 계산하는 간격의 상한. 본 계산(5분)보다 짧다 — 놓침은 진행 중인 세션을 보는 값이라
 * 상관없는 저장소의 규칙 파일 하나 때문에 몇 분 지난 값이 보이면 안 된다.
 */
const UNREAD_RETRY_MAX_MS = 30_000;
/** 실패를 알려 줄 시간 — 이보다 오래된 실패는 기다리던 화면이 떠난 것이라 버리고 다시 계산한다. */
const FAILURE_NOTICE_MS = 30_000;
/** 메모 상한 — 오래된 것부터 버린다(화면은 한 번에 몇 개만 연다). */
const MEMO_MAX = 64;

export type WorkerState<T> =
  | { status: 'ready'; data: T }
  | { status: 'stale'; data: T; retryAfterMs: number }
  | { status: 'computing'; retryAfterMs: number }
  | { status: 'failed'; error: string };

interface Entry<T> {
  computing: boolean;
  /** 마지막 계산이 끝난 시각. */
  at: number;
  data: T | null;
  error: string | null;
  /** 규칙을 다 읽지 못했거나 계산에 실패한 것이 이어진 횟수(0 = 다 읽은 값). */
  unread: number;
  source: object | undefined;
}

export interface WorkerMemo<T> {
  /**
   * 상태를 돌려주고, 필요하면 run 으로 Worker 에 계산을 맡긴다.
   *  - 5초(keepMs) 안의 값이면 ready. 읽지 못한 규칙이 있는 값이면 stale 로 주고, 간격(5초부터 두 배씩, 30초나 keepMs 까지)이 지나야 다시 계산한다.
   *  - 지났으면 stale 로 지난 값을 주고 다시 계산. 값이 없으면 computing. 같은 키의 계산은 한 번만 맡긴다.
   *  - source(계산의 재료)를 주면, 다 읽은 값은 재료가 그대로인 동안 지나도 ready 다.
   *  - 지난 값이 있는데 실패했으면 읽지 못한 것과 같은 간격으로 다시 계산한다.
   *  - 값 없이 실패했으면 failed 를 한 번 돌려주고 다음 요청이 다시 맡긴다. Worker 를 쓸 수 없으면 failed.
   */
  get(key: string, run: (runner: DocsHealthRunner) => Promise<T> | undefined, now?: number, source?: object): WorkerState<T>;
  /** 판정 입력을 바꾼 뒤 바로 새로 계산해야 할 때. */
  clear(): void;
}

/**
 * @param rulesUnread 읽지 못한 규칙 때문에 틀릴 수 있는 값인가
 * @param keepMs 값을 다시 계산하지 않는 시간. 오래 걸리는 계산에 짧게 주면 화면을 열어 둔 내내 Worker 가 쉬지 못한다.
 */
export function createWorkerMemo<T>(name: string, rulesUnread: (data: T) => boolean, keepMs = WORKER_MEMO_MS): WorkerMemo<T> {
  const entries = new Map<string, Entry<T>>();

  /** 지난 값은 새 값이 올 때까지 둔다. */
  const kick = (key: string, job: Promise<T>, old: T | null, unread: number, source: object | undefined): void => {
    entries.delete(key);
    for (const [k, e] of entries) {
      if (entries.size < MEMO_MAX) break;
      if (!e.computing) entries.delete(k);
    }
    const entry: Entry<T> = { computing: true, at: 0, data: old, error: null, unread, source };
    entries.set(key, entry);
    job
      .then((data) => {
        entry.data = data;
        entry.unread = rulesUnread(data) ? unread + 1 : 0;
      })
      .catch((err: unknown) => {
        entry.error = err instanceof Error ? err.message : String(err);
        entry.unread = unread + 1;
        logVerbose(`[${name}] compute failed: ${entry.error}`);
      })
      .finally(() => {
        // 메모 수명은 끝난 때부터 센다 — 맡긴 때부터 세면 오래 기다린 값이 받기도 전에 지나 계산만 되풀이한다.
        entry.at = Date.now();
        entry.computing = false;
      });
  };

  return {
    get(key, run, now = Date.now(), source) {
      const hit = entries.get(key);
      const old = hit?.data ?? null;
      if (hit && !hit.computing) {
        if (old) {
          const left = hit.at + (hit.unread === 0 ? keepMs : Math.min(Math.max(UNREAD_RETRY_MAX_MS, keepMs), unreadRetryMs(hit.unread))) - now;
          if (hit.unread === 0 && source !== undefined && hit.source === source) return { status: 'ready', data: old };
          if (left > 0) return hit.unread === 0 ? { status: 'ready', data: old } : { status: 'stale', data: old, retryAfterMs: Math.max(500, left) };
        }
        if (hit.error !== null && !old) {
          entries.delete(key);
          if (now - hit.at < FAILURE_NOTICE_MS) return { status: 'failed', error: hit.error };
        }
      }
      if (!hit?.computing) {
        const runner = activeDocsHealthRunner();
        if (runner) kick(key, run(runner) ?? Promise.reject(new Error(`docs-health worker cannot compute ${name}`)), old, hit?.unread ?? 0, source);
        else if (!old) return { status: 'failed', error: 'docs-health worker is not running' };
      }
      return old ? { status: 'stale', data: old, retryAfterMs: RETRY_AFTER_MS } : { status: 'computing', retryAfterMs: RETRY_AFTER_MS };
    },
    clear: () => entries.clear(),
  };
}
