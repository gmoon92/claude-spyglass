/**
 * usage-limits.ts — 구독 한도(5시간·7일 창) 마지막 관측을 화면용 값으로
 *
 * 책임:
 *   proxy_requests.rate_limit_json(Migration 077) 중 값이 있는 최신 1행을 읽어
 *   "5시간 창 n% / 주간 n%" 와 리셋 시각·상태로 바꾼다.
 *
 * 입력 형식(실제 응답 캡처 2026-12-10, 접두 `anthropic-ratelimit-unified-` 를 뗀 이름):
 *   5h-utilization "0.45"(0~1 비율) · 5h-reset "1796926200"(epoch 초) · 5h-status "allowed"
 *   7d-utilization · 7d-reset · 7d-status · representative-claim "seven_day" · status · reset
 *   — Claude Code statusline 의 rate_limits.five_hour/seven_day(used_percentage 0~100, resets_at 초)와 같은 값이다.
 *
 * 규칙:
 *   - 마지막 관측 1행만 쓴다(응답이 끝난 시각 기준 — latestByEnd). 계정(조직)이 바뀌어도 이전 계정 값과 섞지 않는다. 조직 ID 는 돌려주지 않는다.
 *   - 값이 '{}' 면 state 'none'(응답은 왔는데 한도 헤더가 없다 — API 키 등). 값 있는 행이 없으면 'unknown'.
 *   - 리셋 시각이 지난 창은 뺀다(statusline 과 같은 규칙). 묶이는 창 리셋(`reset`)이 지났으면 status·claim 도 뺀다.
 *   - 창마다 window_state 로 null 의 이유를 준다: reset(리셋이 지나 다음 응답 때 새 값) · absent(헤더에 이 창이 없음·읽을 수 없음 —
 *     이 한도가 없는 계정). 화면은 reset 이면 "다시 참", absent 면 줄을 뺀다(5.0.0 검증 #7). state 가 ok 가 아니면 null.
 *     reset 인 창은 refilled_at 에 그 리셋 시각을 준다(화면이 날짜 계산 없이 "15:40에 다시 찼습니다").
 *   - 마지막 관측이 15분을 넘으면 stale — 값은 그대로 준다(리셋 전에는 줄지 않으니 "적어도 이만큼" 이다). 새 값은 프록시를 거친 응답 때만 온다.
 *   - five_hour_full_at: 최근 30분 속도가 이어지면 5시간 창을 다 쓰는 시각. 주간 창에는 주지 않는다 — 30분 속도로 며칠 뒤를 말하면
 *     기록에서 이틀 넘게 어긋났다(5시간 창은 가운데값 10분 안팎).
 *   - 퍼센트는 소수 첫째 자리까지(0.45 × 100 = 45.000…01 같은 부동소수 잔여를 지운다).
 *
 * 프록시를 거치지 않은 세션의 값은 server runtime/usage-snapshot.ts 가 상태 줄 파일에서 읽어 이 값과 합친다.
 * 호출 흐름: server routes/usage-limits.ts → getUsageLimits · getLimitWeek(db, Date.now())
 */

import type { Database } from 'bun:sqlite';
import type { LimitWeek, LimitWeekPoint } from '@spyglass/types';
import { indexedBy } from './first-screen-indexes';

export interface UsageLimitWindow {
  /** 창 사용률(0~100). */
  used_percentage: number;
  /** 창이 리셋되는 시각(ms). */
  resets_at: number;
  /** allowed / allowed_warning / rejected — 헤더 원문, 없으면 null. */
  status: string | null;
}

/** 창 값의 상태 — ok: 값 있음 · reset: 리셋 시각이 지나 값을 뺐다(다음 응답 때 새 값) · absent: 헤더에 이 창이 없다(읽을 수 없는 값 포함). */
export type UsageLimitWindowState = 'ok' | 'reset' | 'absent';

export interface UsageLimits {
  /** ok=한도 관측 있음, none=응답은 왔는데 한도 정보 없음(구독 아님), unknown=관측 없음 */
  state: 'ok' | 'none' | 'unknown';
  /** 마지막 관측 시각(ms) — 그 응답이 끝난 시각(요청 시작 + 응답 시간). */
  observed_at: number | null;
  /** 마지막 관측이 USAGE_STALE_MS 보다 오래됐다 — 지금 사용률이 아니다. 관측이 없으면 false. */
  stale: boolean;
  /** 전체 상태(헤더 unified-status). */
  status: string | null;
  /** 지금 묶이는 창 — five_hour / seven_day 등(헤더 unified-representative-claim). */
  representative_claim: string | null;
  five_hour: UsageLimitWindow | null;
  seven_day: UsageLimitWindow | null;
  /** 창마다 값이 없는 이유(state 가 ok 일 때만, 아니면 null). 옛 클라이언트는 무시해도 된다(five_hour·seven_day 는 그대로). */
  window_state: { five_hour: UsageLimitWindowState; seven_day: UsageLimitWindowState } | null;
  /** 리셋이 지난 창(window_state reset)의 그 리셋 시각(ms) — 화면 "15:40에 다시 찼습니다". 그 밖의 창은 null, state 가 ok 가 아니면 null. */
  refilled_at: { five_hour: number | null; seven_day: number | null } | null;
  /** 이 속도면 5시간 창을 다 쓰는 시각(ms). 다시 차기 전에 닿지 않거나, 자료가 10분치보다 적거나, 관측이 오래됐으면 null. */
  five_hour_full_at: number | null;
}

/**
 * "최신" 후보 — 값이 있는 행 중 요청 시작이 늦은 LATEST_CANDIDATES 행(077 부분 색인을 그대로 탄다).
 * 헤더는 응답과 함께 오므로 최신은 **응답이 끝난 시각**(timestamp + response_time_ms)이 가장 늦은 행이다(ADR-003 2).
 * 시작 순으로 1행만 고르면 늦게 끝난 긴 스트림의 더 새 헤더가 그 뒤에 시작한 짧은 요청에 밀린다.
 * 끝난 시각 정렬은 색인을 못 타므로 후보만 읽어 JS 에서 고른다. 동시에 도는 요청이 이보다 많을 일은 없다.
 */
const LATEST_CANDIDATES = 20;
const latestCandidates = (db: Database): CandidateRow[] => db.query(`
  SELECT timestamp, response_time_ms, anthropic_org_id, rate_limit_json FROM proxy_requests ${indexedBy(db, 'idx_proxy_requests_limits', 'idx_proxy_requests_rate_limit')}
  WHERE rate_limit_json IS NOT NULL
  ORDER BY timestamp DESC
  LIMIT ${LATEST_CANDIDATES}
`).all() as CandidateRow[];

/** 웹 상단 칸이 "○분 전" 을 붙이는 기준(quota-view.ts STALE_MS)과 같은 값. */
export const USAGE_STALE_MS = 15 * 60_000;

const EMPTY: Omit<UsageLimits, 'state' | 'observed_at' | 'stale'> = {
  status: null, representative_claim: null, five_hour: null, seven_day: null, window_state: null, refilled_at: null, five_hour_full_at: null,
};

export function getUsageLimits(db: Database, nowMs: number): UsageLimits {
  const row = latestByEnd(latestCandidates(db));
  if (!row) return { state: 'unknown', observed_at: null, stale: false, ...EMPTY };
  const stale = nowMs - row.endedAt > USAGE_STALE_MS;

  let headers: Record<string, string>;
  try {
    headers = JSON.parse(row.rate_limit_json) as Record<string, string>;
  } catch {
    return { state: 'unknown', observed_at: null, stale: false, ...EMPTY };
  }
  if (Object.keys(headers).length === 0) return { state: 'none', observed_at: row.endedAt, stale, ...EMPTY };

  const resetMs = epochSecToMs(headers['reset']);
  const claimExpired = resetMs != null && resetMs <= nowMs;
  const five = toWindow(headers, '5h', nowMs);
  const week = toWindow(headers, '7d', nowMs);
  return {
    state: 'ok',
    observed_at: row.endedAt,
    stale,
    status: claimExpired ? null : headers['status'] ?? null,
    representative_claim: claimExpired ? null : headers['representative-claim'] ?? null,
    five_hour: five.window,
    seven_day: week.window,
    window_state: { five_hour: five.state, seven_day: week.state },
    refilled_at: { five_hour: five.refilledAt, seven_day: week.refilledAt },
    five_hour_full_at: five.window ? fiveHourFullAt(readPace(db, nowMs).filter((o) => o.account === row.anthropic_org_id), nowMs) : null,
  };
}

const WEEK_MS = 7 * 86_400_000;
const HOUR_MS = 3_600_000;

/** 7일 창이 차 온 길과 같은 계정의 바로 앞 창(T25). 마지막 관측의 계정과 창을 지금 것으로 본다. */
export function getLimitWeek(db: Database, nowMs: number): LimitWeek {
  const none: LimitWeek = { since: null, resets_at: null, points: [], last: null };
  const last = latestByEnd(latestCandidates(db));
  const resetsAt = last && weekResetOf(last.rate_limit_json);
  if (!last || !resetsAt) return none;
  const org = last.anthropic_org_id;
  // 다시 0 이 되고 아직 새 답이 없다.
  if (resetsAt <= nowMs) return { ...none, since: resetsAt, last: weekBefore(db, org, resetsAt) };
  const since = resetsAt - WEEK_MS;
  return { since, resets_at: resetsAt, points: weekPoints(db, org, resetsAt, nowMs), last: weekBefore(db, org, since) };
}

function weekResetOf(json: string): number | null {
  try {
    return epochSecToMs((JSON.parse(json) as Record<string, string>)['7d-reset']);
  } catch {
    return null;
  }
}

/** 한 주 넘게 떨어진 것은 바로 앞이 아니다. 창이 바뀌는 사이에 보낸 요청은 새 창의 값을 받아 오므로 건너뛴다. */
function weekBefore(db: Database, org: string | null, since: number): LimitWeek['last'] {
  const rows = db.query(`SELECT rate_limit_json AS json FROM proxy_requests ${indexedBy(db, 'idx_proxy_requests_limits', 'idx_proxy_requests_rate_limit')}
    WHERE rate_limit_json IS NOT NULL AND anthropic_org_id IS ? AND timestamp < ? AND timestamp >= ? ORDER BY timestamp DESC LIMIT ${LATEST_CANDIDATES}`)
    .all(org, since, since - WEEK_MS) as { json: string }[];
  const resetsAt = rows.map((r) => weekResetOf(r.json)).find((at) => at !== null && at < since + WEEK_MS - HOUR_MS);
  if (!resetsAt) return null;
  const points = weekPoints(db, org, resetsAt, since);
  return points.length > 0 ? { since: resetsAt - WEEK_MS, points } : null;
}

/** 시간마다 읽는 마지막 기록의 수. 동시에 돈 요청은 답이 뒤바뀌어 와 하나만 보면 낮은 값일 수 있다. */
const PER_HOUR = 5;

/**
 * 창 하나가 차 온 길 — 시간마다 가장 찬 값. 계정과 리셋 시각이 같은 것만 잇는다.
 * 창 안에서 사용률은 줄지 않는다. 그래서 그 시간의 모든 기록을 풀지 않고 마지막 몇 개만 보고, 앞의 값보다 낮으면 앞의 값으로 둔다.
 */
function weekPoints(db: Database, org: string | null, resetsAt: number, to: number): LimitWeekPoint[] {
  const lastOf = db.query(`SELECT timestamp AS at, rate_limit_json AS json FROM proxy_requests ${indexedBy(db, 'idx_proxy_requests_limits', 'idx_proxy_requests_rate_limit')}
    WHERE rate_limit_json IS NOT NULL AND timestamp >= ? AND timestamp < ? AND anthropic_org_id IS ? ORDER BY timestamp DESC LIMIT ${PER_HOUR}`);
  const points: LimitWeekPoint[] = [];
  const since = resetsAt - WEEK_MS;
  for (let hour = Math.floor(since / HOUR_MS) * HOUR_MS; hour <= to; hour += HOUR_MS) {
    const seen = (lastOf.all(Math.max(hour, since), Math.min(hour + HOUR_MS, to + 1), org) as { at: number; json: string }[]).flatMap(({ at, json }) => {
      const reset = weekResetOf(json);
      const used = reset !== null && Math.abs(reset - resetsAt) < HOUR_MS ? Number((JSON.parse(json) as Record<string, string>)['7d-utilization'] ?? NaN) : NaN;
      return Number.isFinite(used) ? [{ at, used: Math.round(used * 1000) / 10 }] : [];
    });
    if (seen.length > 0) points.push({ at: seen[0]!.at, used: Math.max(points.at(-1)?.used ?? 0, ...seen.map((x) => x.used)) });
  }
  return points;
}

/** 속도를 재는 기간과, 재는 데 필요한 가장 짧은 자료. */
const PACE_WINDOW_MS = 30 * 60_000;
const PACE_MIN_SPAN_MS = 10 * 60_000;
/** 예고 시각은 5분 단위로 올린다 — 분까지 맞는 값이 아니다. */
const FULL_AT_STEP_MS = 5 * 60_000;

interface Observation { account: string | null; endedAt: number; headers: Record<string, string> }

/** 최근 30분의 한도 헤더 — 응답이 끝난 순. */
function readPace(db: Database, nowMs: number): Observation[] {
  const rows = db.query(`SELECT timestamp, response_time_ms, anthropic_org_id, rate_limit_json FROM proxy_requests ${indexedBy(db, 'idx_proxy_requests_limits', 'idx_proxy_requests_rate_limit')}
    WHERE rate_limit_json IS NOT NULL AND timestamp >= ? AND timestamp <= ?`).all(nowMs - PACE_WINDOW_MS, nowMs) as CandidateRow[];
  return rows.flatMap((r) => {
    try {
      return [{ account: r.anthropic_org_id, endedAt: r.timestamp + (r.response_time_ms ?? 0), headers: JSON.parse(r.rate_limit_json) as Record<string, string> }];
    } catch {
      return [];
    }
  }).sort((a, b) => a.endedAt - b.endedAt);
}

/** 한 계정의 관측으로 5시간 창을 다 쓰는 시각을 어림한다. 마지막 관측과 같은 창(리셋 시각이 같은 것)만 쓴다. */
function fiveHourFullAt(seen: Observation[], nowMs: number): number | null {
  const last = seen.at(-1);
  const resetsAt = epochSecToMs(last?.headers['5h-reset']);
  if (!last || resetsAt == null || nowMs - last.endedAt > USAGE_STALE_MS) return null;
  const used = seen.filter((o) => o.headers['5h-reset'] === last.headers['5h-reset'])
    .map((o) => ({ at: o.endedAt, permille: Math.round(Number(o.headers['5h-utilization']) * 1000) }))
    .filter((o) => Number.isFinite(o.permille));
  if (used.length === 0) return null;
  const span = last.endedAt - used[0].at;
  // 동시에 돈 요청은 답이 뒤바뀌어 온다. 창 안에서 사용률은 줄지 않으므로 큰 값이 지금 값이다.
  const permille = Math.max(...used.map((o) => o.permille));
  const rise = permille - used[0].permille;
  if (span < PACE_MIN_SPAN_MS || rise <= 0 || permille >= 1000) return null;
  const fullAt = Math.ceil((last.endedAt + ((1000 - permille) * span) / rise) / FULL_AT_STEP_MS) * FULL_AT_STEP_MS;
  return fullAt > nowMs && fullAt < resetsAt ? fullAt : null;
}

/** 계정·창 하나의 한도 판정(헤더 status 그대로) — 알림이 쓴다. account 는 판정에만 쓰고 밖으로 내지 않는다. */
export interface LimitState {
  account: string | null;
  window: 'five_hour' | 'seven_day';
  status: string;
  used_percentage: number;
  resets_at: number;
  full_at: number | null;
}

/** 최근 30분에 답을 받은 계정마다 마지막 관측의 창 둘. 계정이 둘이면 상태가 번갈아 와서 섞으면 바뀐 것처럼 보인다. */
export function getLimitStates(db: Database, nowMs: number): LimitState[] {
  const byAccount = Map.groupBy(readPace(db, nowMs), (o) => o.account);
  return [...byAccount].flatMap(([account, seen]) => {
    const { headers } = seen.at(-1)!;
    return ([['5h', 'five_hour'], ['7d', 'seven_day']] as const).flatMap(([key, name]) => {
      const { window } = toWindow(headers, key, nowMs);
      if (!window?.status) return [];
      return [{ account, window: name, ...window, status: window.status, full_at: key === '5h' ? fiveHourFullAt(seen, nowMs) : null }];
    });
  });
}

interface CandidateRow { timestamp: number; response_time_ms: number | null; anthropic_org_id: string | null; rate_limit_json: string }

/** 응답이 끝난 시각이 가장 늦은 후보(같으면 먼저 읽은 — 시작이 늦은 — 행). 응답 시간이 없으면 시작 시각. */
function latestByEnd(rows: CandidateRow[]): (CandidateRow & { endedAt: number }) | null {
  let best: (CandidateRow & { endedAt: number }) | null = null;
  for (const r of rows) {
    const endedAt = r.timestamp + (r.response_time_ms ?? 0);
    if (!best || endedAt > best.endedAt) best = { ...r, endedAt };
  }
  return best;
}

function toWindow(
  headers: Record<string, string>, key: '5h' | '7d', nowMs: number,
): { window: UsageLimitWindow | null; state: UsageLimitWindowState; refilledAt: number | null } {
  const utilization = Number(headers[`${key}-utilization`]);
  const resetsAt = epochSecToMs(headers[`${key}-reset`]);
  if (headers[`${key}-utilization`] == null || !Number.isFinite(utilization) || resetsAt == null) return { window: null, state: 'absent', refilledAt: null };
  if (resetsAt <= nowMs) return { window: null, state: 'reset', refilledAt: resetsAt };
  return {
    window: { used_percentage: Math.round(utilization * 1000) / 10, resets_at: resetsAt, status: headers[`${key}-status`] ?? null },
    state: 'ok',
    refilledAt: null,
  };
}

function epochSecToMs(value: string | undefined): number | null {
  if (value == null || value === '') return null;
  const sec = Number(value);
  return Number.isFinite(sec) ? sec * 1000 : null;
}
