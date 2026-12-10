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
 *   - 마지막 관측 1행만 쓴다. 계정(조직)이 바뀌어도 이전 계정 값과 섞지 않는다. 조직 ID 는 돌려주지 않는다.
 *   - 값이 '{}' 면 state 'none'(응답은 왔는데 한도 헤더가 없다 — API 키 등). 값 있는 행이 없으면 'unknown'.
 *   - 리셋 시각이 지난 창은 뺀다(statusline 과 같은 규칙). 묶이는 창 리셋(`reset`)이 지났으면 status·claim 도 뺀다.
 *   - 퍼센트는 소수 첫째 자리까지(0.45 × 100 = 45.000…01 같은 부동소수 잔여를 지운다).
 *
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

export interface UsageLimits {
  /** ok=한도 관측 있음, none=응답은 왔는데 한도 정보 없음(구독 아님), unknown=관측 없음 */
  state: 'ok' | 'none' | 'unknown';
  /** 마지막 관측(그 응답을 받은 요청) 시각(ms). */
  observed_at: number | null;
  /** 전체 상태(헤더 unified-status). */
  status: string | null;
  /** 지금 묶이는 창 — five_hour / seven_day 등(헤더 unified-representative-claim). */
  representative_claim: string | null;
  five_hour: UsageLimitWindow | null;
  seven_day: UsageLimitWindow | null;
}

const SQL_LATEST = `
  SELECT timestamp, rate_limit_json FROM proxy_requests
  WHERE rate_limit_json IS NOT NULL
  ORDER BY timestamp DESC
  LIMIT 1
`;

const EMPTY: Omit<UsageLimits, 'state' | 'observed_at'> = {
  status: null, representative_claim: null, five_hour: null, seven_day: null,
};

export function getUsageLimits(db: Database, nowMs: number): UsageLimits {
  const row = db.query(SQL_LATEST).get() as { timestamp: number; rate_limit_json: string } | null;
  if (!row) return { state: 'unknown', observed_at: null, ...EMPTY };

  let headers: Record<string, string>;
  try {
    headers = JSON.parse(row.rate_limit_json) as Record<string, string>;
  } catch {
    return { state: 'unknown', observed_at: null, ...EMPTY };
  }
  if (Object.keys(headers).length === 0) return { state: 'none', observed_at: row.timestamp, ...EMPTY };

  const resetMs = epochSecToMs(headers['reset']);
  const claimExpired = resetMs != null && resetMs <= nowMs;
  return {
    state: 'ok',
    observed_at: row.timestamp,
    status: claimExpired ? null : headers['status'] ?? null,
    representative_claim: claimExpired ? null : headers['representative-claim'] ?? null,
    five_hour: toWindow(headers, '5h', nowMs),
    seven_day: toWindow(headers, '7d', nowMs),
  };
}

function toWindow(headers: Record<string, string>, key: '5h' | '7d', nowMs: number): UsageLimitWindow | null {
  const utilization = Number(headers[`${key}-utilization`]);
  const resetsAt = epochSecToMs(headers[`${key}-reset`]);
  if (headers[`${key}-utilization`] == null || !Number.isFinite(utilization) || resetsAt == null) return null;
  if (resetsAt <= nowMs) return null;
  return {
    used_percentage: Math.round(utilization * 1000) / 10,
    resets_at: resetsAt,
    status: headers[`${key}-status`] ?? null,
  };
}

function epochSecToMs(value: string | undefined): number | null {
  if (value == null || value === '') return null;
  const sec = Number(value);
  return Number.isFinite(sec) ? sec * 1000 : null;
}
