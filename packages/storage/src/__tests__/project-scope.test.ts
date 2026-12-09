/**
 * project-scope — 대시보드 집계를 한 프로젝트로 좁히기 (프로젝트 선택 전체 적용).
 *
 * 재현한 문제: 프로젝트를 골라도 지표·캐시·최근 요청·요청 유형 집계가 모든 프로젝트 값이었다
 *   (dashboard·requests·stats/cache 가 project 를 받지 않음).
 *
 * 검증 핵심:
 *  - 범위가 없으면(null) 기존 전체 집계 그대로.
 *  - 범위가 있으면 그 프로젝트 세션의 행만 센다 — 별칭 이름도 같은 프로젝트.
 *  - 요약 표(stats_hourly)를 쓰던 집계(요청 통계·유형별·캐시)도 같은 행을 센다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createEvent } from '../queries/event';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { resolveProjectScope, inScope } from '../queries/project-scope';
import { upsertProjectAlias } from '../queries/project-alias';
import { getAllRequests, getRequestsByType } from '../queries/request/read';
import { getStripStats } from '../queries/request/aggregate-strip';
import { getAvgPromptDurationMs, getP95DurationMs } from '../queries/request/aggregate-latency';
import { getRequestStats, getRequestStatsByType } from '../queries/request/aggregate-general';
import { getCacheStats } from '../queries/request/aggregate-cache';
import { getTokenUsageTotals } from '../queries/request/token-usage';
import { getToolStats } from '../queries/request/aggregate-tool';
import { getSessionStats } from '../queries/session/aggregate';

let db: Database;
let seq = 0;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
  createSession(db, { id: 'a1', project_name: 'alpha', started_at: 1 });
  createSession(db, { id: 'a2', project_name: 'alpha-old', started_at: 1 });
  createSession(db, { id: 'b1', project_name: 'beta', started_at: 1 });
  // alpha: 도구 2(10ms·30ms) + 프롬프트 1, beta: 도구 1(500ms) + 실패 1
  tool('a1', 'Read', 10, 100);
  tool('a2', 'Bash', 30, 200);
  prompt('a1', 1000, 4000, 500);
  tool('b1', 'Bash', 500, 900);
  createEvent(db, {
    event_id: `e-${++seq}`, event_type: 'PostToolUseFailure', session_id: 'b1', cwd: '/w', timestamp: 1000,
    payload: JSON.stringify({ tool_name: 'Bash', tool_input: {}, error: 'x', is_interrupt: false }),
  });
});
afterEach(() => db.close());

function tool(session: string, name: string, duration: number, tokens: number): void {
  createRequest(db, {
    id: `r-${++seq}`, session_id: session, timestamp: 1000 + seq, type: 'tool_call' as never,
    tool_name: name, event_type: 'tool', tokens_input: tokens, tokens_output: 0, tokens_total: tokens,
    duration_ms: duration, tokens_confidence: 'high',
  });
}
function prompt(session: string, input: number, cacheRead: number, cacheCreate: number): void {
  createRequest(db, {
    id: `r-${++seq}`, session_id: session, timestamp: 1000 + seq, type: 'prompt' as never,
    tokens_input: input, tokens_output: 0, tokens_total: input, tokens_confidence: 'high',
    cache_read_tokens: cacheRead, cache_creation_tokens: cacheCreate,
  } as never);
}

describe('resolveProjectScope', () => {
  it('비면 null, 이름이면 그 프로젝트 세션(별칭 포함)', () => {
    expect(resolveProjectScope(db, null)).toBeNull();
    expect(resolveProjectScope(db, '  ')).toBeNull();
    expect([...resolveProjectScope(db, 'alpha')!.sessionIds]).toEqual(['a1']);
    upsertProjectAlias(db, { alias: 'alpha-old', project_name: 'alpha' });
    expect([...resolveProjectScope(db, 'alpha')!.sessionIds].sort()).toEqual(['a1', 'a2']);
    expect([...resolveProjectScope(db, 'none')!.sessionIds]).toEqual([]);
  });

  it('inScope — 범위 없으면 늘 true, 세션 없는 행은 범위 밖', () => {
    const s = resolveProjectScope(db, 'beta')!;
    expect(inScope(null, 'a1')).toBe(true);
    expect(inScope(s, 'b1')).toBe(true);
    expect(inScope(s, 'a1')).toBe(false);
    expect(inScope(s, null)).toBe(false);
  });
});

describe('범위 집계', () => {
  it('최근 요청 목록·유형별 목록은 그 프로젝트 행만', () => {
    const beta = resolveProjectScope(db, 'beta');
    expect(getAllRequests(db, 100).length).toBe(4);
    expect(getAllRequests(db, 100, undefined, undefined, beta).map((r) => r.session_id)).toEqual(['b1']);
    expect(getRequestsByType(db, 'tool_call', 100, 0, undefined, undefined, beta).length).toBe(1);
  });

  it('응답 시간·P95·오류율은 그 프로젝트 기준', () => {
    const alpha = resolveProjectScope(db, 'alpha');
    const beta = resolveProjectScope(db, 'beta');
    expect(getAvgPromptDurationMs(db, undefined, undefined, alpha)).toBe(10);
    expect(getP95DurationMs(db, undefined, undefined, beta)).toBe(500);
    // 전체: 완료 3 + 실패 1 → 0.25, alpha: 실패 없음 → 0, beta: 1/(1+1) → 0.5
    expect(getStripStats(db).error_rate).toBe(0.25);
    expect(getStripStats(db, undefined, undefined, alpha).error_rate).toBe(0);
    expect(getStripStats(db, undefined, undefined, beta).error_rate).toBe(0.5);
  });

  it('요약 표 집계(요청 통계·유형별·캐시)도 같은 행을 센다', () => {
    const alpha = resolveProjectScope(db, 'alpha');
    // 요약 표와 같은 규칙: event_type 없음(prompt) 또는 'tool' 행 — a1 도구 1 + 프롬프트 1
    expect(getRequestStats(db, undefined, undefined, alpha).total_requests).toBe(2);
    const types = getRequestStatsByType(db, undefined, undefined, alpha);
    expect(types.map((t) => [t.type, t.count])).toEqual([['prompt', 1], ['tool_call', 1]]);
    // 프로젝트별 합 = 요약 표(stats_hourly) 전체 값 — 같은 행을 센다
    const all = ['alpha', 'alpha-old', 'beta'].map((p) => resolveProjectScope(db, p));
    const sum = (f: (s: ReturnType<typeof resolveProjectScope>) => number) => all.reduce((n, s) => n + f(s), 0);
    expect(sum((s) => getRequestStats(db, undefined, undefined, s).total_requests)).toBe(getRequestStats(db).total_requests);
    expect(sum((s) => getRequestStats(db, undefined, undefined, s).total_tokens)).toBe(getRequestStats(db).total_tokens);
    expect(sum((s) => getCacheStats(db, undefined, undefined, s).cacheReadTokens)).toBe(getCacheStats(db).cacheReadTokens);
    const typeCount = (rows: { count: number }[]) => rows.reduce((n, r) => n + r.count, 0);
    expect(sum((s) => typeCount(getRequestStatsByType(db, undefined, undefined, s)))).toBe(typeCount(getRequestStatsByType(db)));
    // 캐시는 토큰 단일 출처(prompt 행 제외 — 직전 턴 값). a1 에 캐시를 실은 응답 행을 더해 범위 거르기를 본다.
    createRequest(db, {
      id: 'c-a1', session_id: 'a1', timestamp: 2000, type: 'response' as never, event_type: 'assistant_response',
      api_request_id: 'msg_c', tokens_input: 1000, tokens_output: 0, tokens_total: 1000, tokens_confidence: 'high',
      cache_read_tokens: 4000, cache_creation_tokens: 500,
    } as never);
    expect(sum((s) => getCacheStats(db, undefined, undefined, s).cacheReadTokens)).toBe(getCacheStats(db).cacheReadTokens);
    const cache = getCacheStats(db, undefined, undefined, alpha);
    // 입력 100(도구) + 1000(응답), 읽기 4000, 쓰기 500 → 4000 / 5600
    expect(cache.cacheReadTokens).toBe(4000);
    expect(cache.hitRate).toBeCloseTo(4000 / 5600, 4);
    expect(getCacheStats(db, undefined, undefined, resolveProjectScope(db, 'beta')).cacheReadTokens).toBe(0);
  });

  it('토큰 합계·도구 통계·세션 통계도 그 프로젝트만', () => {
    const beta = resolveProjectScope(db, 'beta');
    expect(getTokenUsageTotals(db, undefined, undefined, beta).tokens_total).toBe(900);
    expect(getTokenUsageTotals(db).tokens_total).toBe(900 + 100 + 200); // prompt 행은 호출 수에서 제외
    const tools = getToolStats(db, 10, undefined, undefined, beta);
    expect(tools.map((t) => [t.tool_name, t.call_count, t.error_count])).toEqual([['Bash', 1, 1]]);
    expect(getSessionStats(db, Date.now(), undefined, undefined, 'beta').total_sessions).toBe(1);
  });

  it('세션이 없는 프로젝트는 모두 0', () => {
    const none = resolveProjectScope(db, 'none');
    expect(getAllRequests(db, 100, undefined, undefined, none)).toEqual([]);
    expect(getTokenUsageTotals(db, undefined, undefined, none).requests).toBe(0);
    expect(getStripStats(db, undefined, undefined, none).error_rate).toBe(0);
  });
});
