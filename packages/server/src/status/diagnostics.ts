/**
 * status/diagnostics.ts — 수집기 자기 진단 판정 (4.17 F11, ADR-003 결정 4, dev-plan 6-5).
 *
 * 왜 상태 항목(evaluate.ts items)과 따로 두나:
 *   이 진단은 설정 화면 진단 칸에만 보인다. 상단 줄·overall 점 색에 넣으면 429 한 번에 "주의" 가 떠 화면이 시끄럽다
 *   (ADR-003: "한도 정보를 읽지 못함" 은 상단 줄에 띄우지 않는다). 그래서 응답의 diagnostics 배열로 내고 overall 은 건드리지 않는다.
 *   상태 항목 순서 계약(evaluate.test.ts)과 4.17 F04 limits 항목과도 겹치지 않는다.
 *
 * 항목(순서 고정):
 *   - api-errors   : 최근 1시간 /v1/messages 의 429·5xx. 하나라도 있으면 warn(수·비율을 detail 로).
 *   - limit-headers: 구독 헤더를 받은 적 있는데 최근 6시간 판정 가능한 응답에 헤더가 하나도 없으면 warn(not-read).
 *                    처음부터 없었으면 API 키 사용자 — 경고하지 않는다(no-subscription).
 *   - cleanup      : 하루 정리가 이어서 두 번 넘게 실패했을 때만 있는 항목. warn·failed(수·까닭을 detail 로).
 *   원천을 읽지 못하면(null) 앞의 둘 다 warn·unreadable — "없음" 과 "읽지 못함" 을 다른 문구로(CON-019).
 * 문구는 주지 않는다. 화면은 `status.diagnostics.<id>.<reason>` 로 번역한다.
 *
 * 의존성: 없음(타입만, 순수 함수). 원천 수: @spyglass/storage getCollectorDiagnosticCounts(status/collect.ts).
 * 호출 흐름: routes/status.ts → collectDiagnosticInputs → evaluateDiagnostics → data.diagnostics
 */

import type { CollectorDiagnosticCounts } from '@spyglass/storage';
import type { CleanupFailures } from '../runtime/cleanup-failures';
import type { StatusLevel } from './evaluate';

export type DiagnosticId = 'api-errors' | 'limit-headers' | 'cleanup';

/** 한 번은 잠금이나 재시작으로도 실패하고 한 시간 뒤에 다시 한다 — 이어서 이만큼 실패하면 알린다. */
const CLEANUP_FAILURES_TO_WARN = 2;

export interface DiagnosticItem {
  id: DiagnosticId;
  level: StatusLevel;
  /** 문구 키 — 화면은 `status.diagnostics.<id>.<reason>`. */
  reason: string;
  /** 고치는 곳. 모두 사용자가 누를 곳이 없어 null(진단 정보 복사로 알린다). */
  fix: null;
  detail: Record<string, unknown>;
}

export function evaluateDiagnostics(counts: CollectorDiagnosticCounts | null, cleanup: CleanupFailures | null): DiagnosticItem[] {
  const items = counts
    ? [evaluateApiErrors(counts.api), evaluateLimitHeaders(counts.limitHeaders)]
    : [diag('api-errors', 'warn', 'unreadable', {}), diag('limit-headers', 'warn', 'unreadable', {})];
  if (cleanup && cleanup.count >= CLEANUP_FAILURES_TO_WARN) items.push(diag('cleanup', 'warn', 'failed', { ...cleanup }));
  return items;
}

function diag(id: DiagnosticId, level: StatusLevel, reason: string, detail: Record<string, unknown>): DiagnosticItem {
  return { id, level, reason, fix: null, detail };
}

function evaluateApiErrors(a: CollectorDiagnosticCounts['api']): DiagnosticItem {
  const bad = a.rateLimited + a.serverErrors;
  const detail = { ...a, ratio: a.total > 0 ? Math.round((bad / a.total) * 1000) / 1000 : null };
  if (a.total === 0) return diag('api-errors', 'ok', 'no-requests', detail);
  // 429 는 "요청 거절·재시도" 이지 한도 도달이 아니다(CON-009) — 한도 도달은 F04 limits 가 헤더 rejected 로만 말한다.
  if (bad > 0) return diag('api-errors', 'warn', 'errors', detail);
  return diag('api-errors', 'ok', 'normal', detail);
}

function evaluateLimitHeaders(h: CollectorDiagnosticCounts['limitHeaders']): DiagnosticItem {
  const detail = { ...h };
  if (h.responses === 0) return diag('limit-headers', 'ok', 'no-responses', detail);
  if (h.withHeaders > 0) return diag('limit-headers', 'ok', 'reading', detail);
  if (h.subscriberSeen) return diag('limit-headers', 'warn', 'not-read', detail);
  return diag('limit-headers', 'ok', 'no-subscription', detail);
}
