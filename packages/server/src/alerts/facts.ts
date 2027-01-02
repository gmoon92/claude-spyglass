/**
 * alerts/facts.ts — 알림 판정에 쓰는 값을 DB 에서 읽는다. 조회 Worker 가 부른다(runtime/read-worker.ts).
 *
 * 하나를 읽지 못해도 나머지는 판정한다 — 읽지 못한 것은 그 종류를 알리지 않는다.
 * 세션 알림(컨텍스트·연속 실패)은 진행 중인 세션만 보고, 워커는 뺀다. 워커는 띄운 세션이 돌본다.
 *
 * 의존성: @spyglass/storage, @spyglass/metrics. 호출 흐름: alerts/watch.ts → read-runner alertFacts → readAlertFacts
 */
import type { Database } from 'bun:sqlite';
import { currentBasis, detectCurrentContext } from '@spyglass/metrics';
import type { ContextBasis } from '@spyglass/types';
import {
  getFrictionSummary, getLimitStates, getRequestAfterSilence, getTypicalDay, isWorkerSession, listAsks, listLiveSessions, LIVE_STALE_THRESHOLD_MS, STUCK_STREAK,
  type LimitState, type TypicalDay,
} from '@spyglass/storage';

/** 연속 실패를 찾는 기간과, 마지막 실패가 이보다 오래됐으면 이미 지나간 일로 보는 시간. */
const FAILURE_WINDOW_MS = 30 * 60_000;
const FAILURE_FRESH_MS = 10 * 60_000;

export interface AlertFacts {
  /** 컨텍스트가 85% 이상인 세션(판정은 metrics detectCurrentContext). 무엇으로 나눌지 모르는 세션은 뺀다. */
  contexts: Array<{ session_id: string; pct: number; basis: ContextBasis }>;
  failures: Array<{ session_id: string; tool: string; streak: number }>;
  /** 답을 기다리는 물음. 글은 싣지 않는다. */
  asks: Array<{ session_id: string; asked_at: number }>;
  limits: LimitState[];
  /** 훅이 30분 조용한 뒤 온 첫 Claude 요청. 프록시를 쓰지 않으면 늘 null. */
  silence: { last_event_at: number; request_at: number } | null;
  usage: TypicalDay | null;
}

function read<T>(run: () => T, missing: T): T {
  try {
    return run();
  } catch {
    return missing;
  }
}

export function readAlertFacts(db: Database, now: number): AlertFacts {
  const watched = read(() => listLiveSessions(db, now).filter((s) => !isWorkerSession(s)).map((s) => s.id), []);
  return {
    contexts: read(() => watched.flatMap((id) => {
      const c = detectCurrentContext(db, id);
      const basis = currentBasis(c);
      return c.stage === 'critical' && basis && basis.why !== 'unknown' ? [{ session_id: id, pct: Math.round(c.latest_pct * 100), basis }] : [];
    }), []),
    failures: read(() => getFrictionSummary(db, { fromTs: now - FAILURE_WINDOW_MS, toTs: now, repeatMin: STUCK_STREAK }).repeated_failures
      .filter((r) => watched.includes(r.session_id) && now - r.last_at <= FAILURE_FRESH_MS)
      .map((r) => ({ session_id: r.session_id, tool: r.tool_name, streak: r.streak })), []),
    asks: read(() => listAsks(db, now).map((a) => ({ session_id: a.sessionId, asked_at: a.at })), []),
    limits: read(() => getLimitStates(db, now), []),
    silence: read(() => getRequestAfterSilence(db, LIVE_STALE_THRESHOLD_MS, now), null),
    usage: read(() => getTypicalDay(db, now), null),
  };
}
