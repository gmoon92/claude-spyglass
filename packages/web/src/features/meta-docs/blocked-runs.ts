/**
 * features/meta-docs/blocked-runs.ts — 도구 탭 '막힌 곳' 카드의 데이터 (5.2 C8)
 *
 * 책임:
 *  - GET /api/friction?turns=1&from=… 의 repeated_failures(같은 도구 연속 실패 묶음)를 카드 행으로 읽는다.
 *  - 좌측에서 고른 프로젝트로 좁힌다(묶음의 project_name).
 *  - 읽지 못하면 null — 0건([])과 다르게 그려야 해서(가짜 0 금지) 호출처가 둘을 나눈다.
 *
 * 기준: 홈 「지금 볼 것」 막힌 곳·메뉴 막대와 같은 원천(repeated_failures)과 같은 창(HomePulse FRICTION_WINDOW_MS)이다.
 *   홈은 활동 중 세션만 세고 이 카드는 모든 세션의 묶음을 보인다 — 활동 중 세션만 거르면 홈 숫자와 같아진다(테스트로 고정).
 * 의존성: react(useState/useEffect), fetch, stores/view-store(지난 값).
 */
import { useCallback, useState } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { FRICTION_WINDOW_MS } from '../dashboard/HomePulse';
import { parseFrictionCause, type FrictionCause } from '../../lib/friction-api';
import { latestRead } from '../../lib/latest-read';
import { useKept, viewKey } from '../../stores/view-store';

/** 카드가 한 번에 보이는 최대 줄 — 연속 실패가 긴 순. */
export const BLOCKED_MAX_ROWS = 5;

export interface BlockedRun {
  sessionId: string;
  projectName: string | null;
  tool: string;
  /** 연속으로 실패한 횟수. */
  streak: number;
  /** 첫 실패가 든 턴 — 누르면 세션 상세가 이 턴으로 열린다. 모르면 null(세션만 연다). */
  firstTurnId: string | null;
  firstTurn: number | null;
  lastTurn: number | null;
  aliasNo: number | null;
  /** 흔한 까닭. 모르면 null. */
  cause: FrictionCause | null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** 응답 data → 막힌 묶음(서버 순서 = 연속 실패 많은 순). 모양이 틀리면 null. */
export function parseBlockedRuns(raw: unknown): BlockedRun[] | null {
  if (!isObj(raw) || !Array.isArray(raw.repeated_failures)) return null;
  return parseBlockedRows(raw.repeated_failures);
}

/** 묶음 배열만 — 주간 요약(/api/friction/week runs)도 같은 모양으로 온다. */
export function parseBlockedRows(rows: unknown[]): BlockedRun[] {
  const runs: BlockedRun[] = [];
  for (const r of rows) {
    if (!isObj(r) || typeof r.session_id !== 'string' || typeof r.tool_name !== 'string') continue;
    runs.push({
      sessionId: r.session_id,
      projectName: strOrNull(r.project_name),
      tool: r.tool_name,
      streak: numOrNull(r.streak) ?? 0,
      firstTurnId: strOrNull(r.first_turn_id),
      firstTurn: numOrNull(r.first_turn_index),
      lastTurn: numOrNull(r.last_turn_index),
      aliasNo: numOrNull(r.alias_no),
      cause: parseFrictionCause(r.cause),
    });
  }
  return runs;
}

/** 전체 보기 sentinel(Sidebar GLOBAL_PROJECT_KEY) — 프로젝트를 고르지 않은 것과 같다. */
const GLOBAL_PROJECT_KEY = '__global__';

/** 프로젝트를 골랐는가 — null·빈 문자열·전체 sentinel 은 고르지 않은 것. */
export function hasProject(project: string | null): project is string {
  return !!project && project !== GLOBAL_PROJECT_KEY;
}

/** 고른 프로젝트의 묶음만, 연속 실패가 긴 순(같으면 서버 순서 유지). */
export function blockedOfProject(runs: BlockedRun[], project: string): BlockedRun[] {
  return runs
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.projectName === project)
    .sort((a, b) => b.r.streak - a.r.streak || a.i - b.i)
    .map(({ r }) => r);
}

const DEFAULT_TIMEOUT_MS = 8000;

/** 최근 창의 막힌 묶음. 실패(HTTP 오류·!success·형식 오류·abort)는 null. */
export async function fetchBlockedRuns(signal?: AbortSignal, now: number = Date.now()): Promise<BlockedRun[] | null> {
  try {
    const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
    const qs = new URLSearchParams({ turns: '1', from: String(now - FRICTION_WINDOW_MS) });
    const res = await fetch(`/api/friction?${qs.toString()}`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    return json.success ? parseBlockedRuns(json.data) : null;
  } catch {
    return null;
  }
}

/** 받아 둔 묶음의 열쇠 — 센 시각(AsOf)을 찾는다. */
export const BLOCKED_VIEW = viewKey('blocked-runs');

export interface BlockedState {
  runs: BlockedRun[] | null;
  loading: boolean;
  /** 마지막 읽기가 실패했다 — 지난 값(runs)이 함께 있을 수 있다. */
  failed: boolean;
  retry: () => void;
}

/**
 * 프로젝트를 고른 동안만 읽는다 — 안 고른 상태는 읽지 않는다. 프로젝트가 바뀌거나 [다시 시도] 하면 다시 읽는다.
 * 답이 오기 전에 떠나도 받던 답은 끝까지 받아 둔다(lib/latest-read).
 * 답에는 모든 프로젝트의 묶음이 들어 있어, 프로젝트를 바꿔도 받아 둔 값을 바로 좁혀 보인다.
 */
export function useBlockedRuns(project: string | null): BlockedState {
  const [kept, put] = useKept<BlockedRun[]>(BLOCKED_VIEW);
  const [failedNow, setFailedNow] = useState(false);
  const [tick, setTick] = useState(0);
  const retry = useCallback(() => setTick((n) => n + 1), []);
  const picked = hasProject(project);
  useScreenEffect(() => {
    if (!picked) return undefined;
    let here = true;
    void latestRead('blocked-runs', BLOCKED_VIEW, (signal) => fetchBlockedRuns(signal)).then((next) => {
      if (here || next !== null) put(next);
      if (here) setFailedNow(next === null);
    });
    return () => { here = false; };
  }, [picked, project, tick, put]);
  return { runs: kept ?? null, loading: picked && kept === undefined, failed: picked && failedNow, retry };
}
