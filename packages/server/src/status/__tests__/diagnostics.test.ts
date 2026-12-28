/**
 * evaluateDiagnostics — 수집기 자기 진단 2항목 판정 (4.17 F11, ADR-003 결정 4, dev-plan 6-5).
 *
 * 고정하는 것:
 *  - 항목 순서 api-errors → limit-headers. 상태 항목(items)과 따로 내고 overall 에 넣지 않는다(설정 진단에만 보임).
 *  - api-errors: 요청 없음 ok·no-requests / 429·5xx 가 하나라도 있으면 warn·errors(수·비율) / 아니면 ok·normal.
 *  - limit-headers: 판정 가능한 응답 없음 ok·no-responses / 헤더 있음 ok·reading /
 *    헤더 없음 + 구독 헤더를 받은 적 있음 warn·not-read / 받은 적 없음 ok·no-subscription(API 키 — 경고하지 않음).
 *  - 원천을 읽지 못하면 두 항목 모두 warn·unreadable("없음" 과 "읽지 못함" 을 구분, CON-019).
 */

import { describe, expect, test } from 'bun:test';
import { evaluateDiagnostics } from '../diagnostics';

const api = (total: number, rateLimited = 0, serverErrors = 0) => ({ windowMs: 3_600_000, total, rateLimited, serverErrors, lastRateLimitedAt: null });
const headers = (responses: number, withHeaders: number, subscriberSeen: boolean) => ({ windowMs: 21_600_000, responses, withHeaders, subscriberSeen });

describe('evaluateDiagnostics', () => {
  test('API 응답 — 요청 없음·정상·이상', () => {
    const quiet = evaluateDiagnostics({ api: api(0), limitHeaders: headers(0, 0, false) }, null);
    expect(quiet.map((d) => d.id)).toEqual(['api-errors', 'limit-headers']);
    expect(quiet[0]).toMatchObject({ level: 'ok', reason: 'no-requests', fix: null });

    expect(evaluateDiagnostics({ api: api(40), limitHeaders: headers(0, 0, false) }, null)[0]).toMatchObject({ level: 'ok', reason: 'normal' });

    const bad = evaluateDiagnostics({ api: api(40, 3, 1), limitHeaders: headers(0, 0, false) }, null)[0];
    expect(bad).toMatchObject({ level: 'warn', reason: 'errors' });
    expect(bad.detail).toEqual({ windowMs: 3_600_000, total: 40, rateLimited: 3, serverErrors: 1, lastRateLimitedAt: null, ratio: 0.1 });
  });

  test('한도 헤더 — 응답 없음·읽는 중·구독인데 끊김·API 키', () => {
    const at = (h: ReturnType<typeof headers>) => evaluateDiagnostics({ api: api(1), limitHeaders: h }, null)[1];
    expect(at(headers(0, 0, true))).toMatchObject({ level: 'ok', reason: 'no-responses' });
    expect(at(headers(10, 3, true))).toMatchObject({ level: 'ok', reason: 'reading' });
    expect(at(headers(10, 0, true))).toMatchObject({ level: 'warn', reason: 'not-read' });
    expect(at(headers(10, 0, false))).toMatchObject({ level: 'ok', reason: 'no-subscription' });
  });

  test('원천을 읽지 못하면 두 항목 모두 warn·unreadable', () => {
    expect(evaluateDiagnostics(null, null).map((d) => [d.id, d.level, d.reason])).toEqual([
      ['api-errors', 'warn', 'unreadable'],
      ['limit-headers', 'warn', 'unreadable'],
    ]);
  });

  test('하루 정리 — 이어서 두 번 실패했을 때부터 알린다', () => {
    const at = (count: number) => evaluateDiagnostics(null, { count, at: 1, error: 'recount of usage failed' }).slice(2);
    expect(at(1)).toEqual([]);
    expect(at(2)).toEqual([{ id: 'cleanup', level: 'warn', reason: 'failed', fix: null, detail: { count: 2, at: 1, error: 'recount of usage failed' } }]);
  });
});
