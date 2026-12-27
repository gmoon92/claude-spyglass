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
 *   - 퍼센트는 소수 첫째 자리까지(0.45 × 100 = 45.000…01 같은 부동소수 잔여를 지운다).
 *
 * 프록시를 거치지 않은 세션의 값은 server runtime/usage-snapshot.ts 가 상태 줄 파일에서 읽어 이 값과 합친다.
 * 호출 흐름: server routes/usage-limits.ts → getUsageLimits(db, Date.now())
 */

import type { Database } from 'bun:sqlite';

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
}

/**
 * "최신" 후보 — 값이 있는 행 중 요청 시작이 늦은 LATEST_CANDIDATES 행(077 부분 색인을 그대로 탄다).
 * 헤더는 응답과 함께 오므로 최신은 **응답이 끝난 시각**(timestamp + response_time_ms)이 가장 늦은 행이다(ADR-003 2).
 * 시작 순으로 1행만 고르면 늦게 끝난 긴 스트림의 더 새 헤더가 그 뒤에 시작한 짧은 요청에 밀린다.
 * 끝난 시각 정렬은 색인을 못 타므로 후보만 읽어 JS 에서 고른다. 동시에 도는 요청이 이보다 많을 일은 없다.
 */
const LATEST_CANDIDATES = 20;
const SQL_LATEST_CANDIDATES = `
  SELECT timestamp, response_time_ms, rate_limit_json FROM proxy_requests
  WHERE rate_limit_json IS NOT NULL
  ORDER BY timestamp DESC
  LIMIT ${LATEST_CANDIDATES}
`;

/** 웹 상단 칸이 "○분 전" 을 붙이는 기준(quota-view.ts STALE_MS)과 같은 값. */
export const USAGE_STALE_MS = 15 * 60_000;

const EMPTY: Omit<UsageLimits, 'state' | 'observed_at' | 'stale'> = {
  status: null, representative_claim: null, five_hour: null, seven_day: null, window_state: null, refilled_at: null,
};

export function getUsageLimits(db: Database, nowMs: number): UsageLimits {
  const row = latestByEnd(db.query(SQL_LATEST_CANDIDATES).all() as CandidateRow[]);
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
  };
}

interface CandidateRow { timestamp: number; response_time_ms: number | null; rate_limit_json: string }

/** 응답이 끝난 시각이 가장 늦은 후보(같으면 먼저 읽은 — 시작이 늦은 — 행). 응답 시간이 없으면 시작 시각. */
function latestByEnd(rows: CandidateRow[]): { endedAt: number; rate_limit_json: string } | null {
  let best: { endedAt: number; rate_limit_json: string } | null = null;
  for (const r of rows) {
    const endedAt = r.timestamp + (r.response_time_ms ?? 0);
    if (!best || endedAt > best.endedAt) best = { endedAt, rate_limit_json: r.rate_limit_json };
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
