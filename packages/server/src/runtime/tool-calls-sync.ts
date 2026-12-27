/**
 * 도구 집계용 좁은 사본(tool_calls, Migration 092)을 뒤에서 채우고, 하루 한 번 원본과 견준다 — 부팅과 훅 저장을 막지 않는다.
 *
 * - 채우기: 3GB DB(요청 16만 행)에서 한 걸음(500행)이 p95 28ms, 전체 330걸음이다. 다 채우기 전의 기간은 조회가 requests 에서
 *   세므로 값은 늘 맞고 느릴 뿐이다. 서버가 멈추면 그치고 다음 시작 때 이어 한다.
 * - 대조: 최근 하루와, 지난 기록 가운데 하루(날마다 돌아가며)를 같은 걸음으로 본다. 새 행은 트리거가 맞추므로 평소에는
 *   다른 행이 없다. 있으면 그 구간을 고치고 경고와 metadata 의 tool_calls_checked 에 남긴다.
 * 호출 흐름: runtime/lifecycle.ts → startToolCallsSync → (한 걸음씩) storage backfillToolCalls·checkToolCalls
 */

import type { Database } from 'bun:sqlite';
import { backfillToolCalls, checkToolCalls, getMetadata, logVerbose, setMetadata } from '@spyglass/storage';

const DAY_MS = 24 * 60 * 60 * 1000;
/** 마지막 대조 결과 — `{"day":"2026-12-28","at":…,"mismatched":0}`. */
export const TOOL_CALLS_CHECKED_KEY = 'tool_calls_checked';

export interface ToolCallsSyncOptions {
  /** 걸음 사이 쉬는 시간 — 훅 저장·조회와 번갈아 돈다. */
  stepMs?: number;
  /** 정리 Worker 가 쓰기 잠금을 오래 잡는 등으로 한 걸음이 실패했을 때 다시 해 볼 간격. */
  retryMs?: number;
  /** 다 채운 뒤 첫 대조까지 — 켠 직후의 화면 조회와 디스크를 다투지 않게 미룬다. */
  firstCheckMs?: number;
  /** 날짜가 바뀌었는지 보는 간격. */
  checkEveryMs?: number;
  stepRows?: number;
}

/** 오늘 견줄 구간 — 최근 하루와, 가장 오래된 기록까지의 날 가운데 하루. */
export function checkRanges(db: Database, now: number): Array<{ from: number; to: number }> {
  const { t } = db.query('SELECT MIN(timestamp) AS t FROM requests').get() as { t: number | null };
  if (t === null) return [];
  const days = Math.max(1, Math.ceil((now - t) / DAY_MS));
  const back = Math.floor(now / DAY_MS) % days;
  const range = (n: number): { from: number; to: number } => ({ from: now - (n + 1) * DAY_MS, to: now - n * DAY_MS });
  return back === 0 ? [range(0)] : [range(0), range(back)];
}

/** isCurrent 가 false 가 되면(서버가 멈췄거나 DB 가 바뀜) 멈춘다. */
export function startToolCallsSync(db: Database, isCurrent: () => boolean, opts: ToolCallsSyncOptions = {}): void {
  const { stepMs = 50, retryMs = 60_000, firstCheckMs = 10 * 60_000, checkEveryMs = 60 * 60_000, stepRows } = opts;
  let warned = false;
  /** 한 걸음 하고, 다음 걸음까지 쉴 시간을 돌려준다. */
  let step: () => number;

  const run = (): void => {
    if (!isCurrent()) return;
    let wait: number;
    try {
      wait = step();
      warned = false;
    } catch (err) {
      if (!warned) console.warn(`[Server] tool_calls sync failed, retrying every ${retryMs / 1000}s:`, err);
      warned = true;
      wait = retryMs;
    }
    setTimeout(run, wait).unref?.();
  };

  const fill = (): number => {
    if (!backfillToolCalls(db, stepRows)) return stepMs;
    logVerbose('[Server] tool_calls backfill done');
    step = check;
    return firstCheckMs;
  };

  let todo: Array<{ from: number; to: number }> = [];
  let mismatched = 0;
  const check = (): number => {
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    if (todo.length === 0) {
      if (lastCheckedDay(db) === day) return checkEveryMs;
      todo = checkRanges(db, now);
      mismatched = 0;
    }
    const current = todo[0];
    if (current) {
      const r = checkToolCalls(db, current.from, current.to, stepRows);
      mismatched += r.mismatched;
      current.to = r.next;
      if (current.to <= current.from) todo.shift();
      if (todo.length > 0) return stepMs;
    }
    setMetadata(db, TOOL_CALLS_CHECKED_KEY, JSON.stringify({ day, at: now, mismatched }));
    if (mismatched > 0) console.warn(`[Server] tool_calls: ${mismatched} row(s) differed from requests and were rebuilt`);
    return checkEveryMs;
  };

  step = fill;
  setTimeout(run, stepMs).unref?.();
}

function lastCheckedDay(db: Database): string | null {
  const raw = getMetadata(db, TOOL_CALLS_CHECKED_KEY);
  return raw === null ? null : (JSON.parse(raw) as { day: string }).day;
}
