/**
 * lib/reread-stale.ts — 서버가 지난 값을 줬거나 바쁘다고 한 조회를 새 값이 올 때까지 다시 읽는다 (5.3.2)
 *
 * 서버는 오래 걸리는 집계(dashboard·home·usage·stats·metrics·requests/top)에 마지막 답을 먼저 주고 뒤에서 다시 센다.
 * 응답 바깥에 붙는 칸:
 *  - 없음: 방금 센 답. 화면이 잰 시간이 곧 계산 시간이다.
 *  - computed_at·compute_ms: 마지막 답. 그 뒤로 기록이 늘지 않아 다시 읽지 않아도 된다.
 *  - 위에 status:'stale'·retry_after_ms: 기록이 늘어 다시 세는 중. 바로 그리고 그 시간 뒤에 다시 읽는다.
 *    (서버를 다시 켠 직후에는 compute_ms 없이 최대 하루 전 값이 온다.)
 *  - 503 { retry_after_ms }: 바쁨. 값이 아니므로 그리지 않고(보던 값이나 자리 표시가 남는다) 다시 읽는다.
 * 다시 읽는 간격은 서버가 준 retry_after_ms 다. 값이 나아가지 않으면(같은 computed_at) 두 배씩 늘린다. 최대 30초.
 * 가려진 창에서는 다시 보일 때까지 쉰다. 다시 읽다 실패하면 보던 값을 두고 멈춘다(다음 새로 고침이 읽는다).
 *
 * 의존성: 없음. 호출 흐름: 훅 → readRereadingStale(read, apply, signal) → fetcher(…, onNote) → noteAnswer(본문)·noteBusy(503).
 */

/** 응답 바깥 칸에서 읽은 것. */
export interface AnswerNote {
  /** 이만큼 뒤에 다시 읽는다. 0 = 다시 읽지 않는다. */
  retryAfterMs: number;
  /** 그 값을 센 시각(ms). 없으면 방금. */
  computedAt?: number;
  /** 그 값을 세는 데 걸린 시간. 없으면 모름. */
  computeMs?: number;
}
export type OnNote = (note: AnswerNote) => void;

const RETRY_DEFAULT_MS = 1500;
const RETRY_MAX_MS = 30_000;

const numberOf = (v: unknown): number | undefined => (typeof v === 'number' && v >= 0 ? v : undefined);

/** 받은 본문의 바깥 칸을 알린다. */
export function noteAnswer(json: unknown, onNote?: OnNote): void {
  const r = json as { status?: unknown; retry_after_ms?: unknown; computed_at?: unknown; compute_ms?: unknown } | null;
  onNote?.({
    retryAfterMs: r?.status === 'stale' ? numberOf(r.retry_after_ms) || RETRY_DEFAULT_MS : 0,
    computedAt: numberOf(r?.computed_at),
    computeMs: numberOf(r?.compute_ms),
  });
}

/** 「바쁘니 조금 뒤에」(503 + retry_after_ms)면 알린다. 그 밖의 실패는 그냥 실패다. */
export async function noteBusy(res: Response, onNote?: OnNote): Promise<void> {
  if (res.status !== 503 || !onNote) return;
  const body = (await res.json().catch(() => null)) as { retry_after_ms?: unknown } | null;
  const retryAfterMs = numberOf(body?.retry_after_ms);
  if (retryAfterMs) onNote({ retryAfterMs });
}

/** ms 가 지나고 창이 보일 때 run 을 한 번 부른다. 돌려준 함수를 부르면 그만둔다. */
export function afterVisible(ms: number, run: () => void): () => void {
  const check = (): void => {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', check);
    run();
  };
  const timer = setTimeout(() => {
    document.addEventListener('visibilitychange', check);
    check();
  }, ms);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', check);
  };
}

/** fetcher 는 실패를 null·빈 배열로 준다. */
const isFallback = (v: unknown): boolean => v === null || (Array.isArray(v) && v.length === 0);

/**
 * read 를 부르고 값을 apply 에 준다(at = 그 값을 센 시각, 방금이면 없음). 새 값이 올 때까지 되풀이한다.
 * signal 이 꺼지면 더 읽지도 apply 하지도 않는다.
 * @param answered 첫 답이 왔을 때 한 번 — 서버가 알려 준 계산 시간(없으면 undefined). lib/live-pace 가 간격을 정한다.
 */
export async function readRereadingStale<T>(
  read: (onNote: OnNote) => Promise<T>,
  apply: (value: T, at?: number) => void,
  signal: AbortSignal,
  answered?: (computeMs?: number) => void,
): Promise<void> {
  let shown = false;
  let wait = 0;
  let lastAt: number | undefined;
  for (let first = true; ; first = false) {
    let note: AnswerNote = { retryAfterMs: 0 };
    const value = await read((n) => { note = n; });
    if (signal.aborted) return;
    if (first) answered?.(note.computeMs);
    // 빈 값은 실패일 수 있다 — 다시 읽을 것이거나 이미 보인 값이 있으면 그리지 않는다.
    if (!isFallback(value) || (note.retryAfterMs === 0 && !shown)) {
      apply(value, note.computedAt);
      shown = true;
    }
    if (note.retryAfterMs === 0) return;
    const stuck = !first && note.computedAt === lastAt;
    lastAt = note.computedAt;
    wait = Math.min(stuck ? Math.max(note.retryAfterMs, wait * 2) : note.retryAfterMs, RETRY_MAX_MS);
    await new Promise<void>((resolve) => {
      const stop = afterVisible(wait, resolve);
      signal.addEventListener('abort', () => { stop(); resolve(); }, { once: true });
    });
    if (signal.aborted) return;
  }
}
