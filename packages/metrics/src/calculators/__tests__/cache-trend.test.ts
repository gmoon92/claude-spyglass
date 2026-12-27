/**
 * cache-trend.test.ts — computeCacheTrend(캐시 적중률 카드) 계약.
 *
 * @description
 *   기준(ux-clarity A6 과 같은 단일 출처 — storage token-usage.ts getCacheUsageHourly):
 *    - 프록시를 거친 세션은 proxy_requests(API 호출 1건 = 1행, 실측).
 *    - 프록시 기록이 없는 세션은 훅 응답·도구 행으로 추정(같은 API 응답은 한 번만), estimated=true.
 *    - prompt 행은 세지 않는다 — prompt 행 usage 는 직전 턴 마지막 호출 값이라 그 시간의 값이 아니다.
 *   1h 버킷 hit_rate = cache_read / (tokens_input + cache_creation + cache_read) — 전체 입력 중 캐시에서 읽은 비율
 *   (2026-12-09 결정: 캐시 쓰기를 빼면 늘 99.9%대라 정보가 없었다). savings_tokens = cache_read.
 *   계산기는 (1) fillHourSlots 빈슬롯 null/0 채움 (2) 끝에서부터 마지막 valid hit_rate (3) savings 합.
 *
 *   재현한 버그: 예전에는 stats_hourly 의 type='prompt' 행만 세서, 직전 턴 값으로 적중률·절감을 냈다.
 *
 * @see packages/metrics/src/calculators/cache-trend.ts
 * @see packages/storage/src/queries/request/token-usage.ts getCacheUsageHourly
 */

import { afterEach, beforeEach, describe, expect, it, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, closeDatabase, createSession, createRequest, createProxyRequest, getCacheStats } from '@spyglass/storage';
import { computeCacheTrend } from '../cache-trend';
import type { TimeWindow } from '../../_shared';

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰면 상대 정리가 이쪽 DB 를 지운다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-cache-trend-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');
const HOUR = 3_600_000;
const T0 = 1778904000000; // 2026-05-16 04:00:00 UTC, hour-aligned
const SESSION = 'cache-sess';
const HOOK_ONLY = 'hook-only-sess';
let seq = 0;

let db: SpyglassDatabase;

beforeEach(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: SESSION, project_name: 'cache', started_at: T0 - 48 * HOUR });
  createSession(db.instance, { id: HOOK_ONLY, project_name: 'cache', started_at: T0 - 48 * HOUR });
});

afterEach(() => {
  closeDatabase();
  for (const ext of ['', '-wal', '-shm']) {
    try { require('fs').unlinkSync(TEST_DB_PATH + ext); } catch {}
  }
});

/** 프록시 실측 1건(API 호출 하나) — SESSION 은 프록시를 거친 세션. */
function insertPrompt(
  id: string,
  timestamp: number,
  fields: { tokens_input?: number; cache_read?: number; cache_create?: number },
): void {
  createProxyRequest(db.instance, {
    id, timestamp, method: 'POST', path: '/v1/messages', status_code: 200, model: 'fx',
    tokens_input: fields.tokens_input ?? 0, tokens_output: 0,
    cache_read_tokens: fields.cache_read ?? 0, cache_creation_tokens: fields.cache_create ?? 0,
    session_id: SESSION, api_request_id: `msg_${id}`,
  });
}

/** 훅 행 — type 별 event_type 은 수집기와 같게. */
function insertHook(
  session: string,
  type: 'prompt' | 'tool_call' | 'response',
  timestamp: number,
  msg: string | null,
  fields: { tokens_input: number; cache_read: number },
): void {
  createRequest(db.instance, {
    id: `h-${++seq}`, session_id: session, timestamp, type: type as never,
    event_type: type === 'prompt' ? 'prompt' : type === 'tool_call' ? 'tool' : 'assistant_response',
    tool_name: type === 'tool_call' ? 'Bash' : undefined, api_request_id: msg, model: 'fx',
    tokens_input: fields.tokens_input, cache_read_tokens: fields.cache_read, cache_creation_tokens: 0,
  } as never);
}

// =============================================================================
// 엣지 / 경계
// =============================================================================

describe('computeCacheTrend — 엣지/경계', () => {
  it('데이터 0건 — 모든 슬롯 hit_rate=null/savings=0, hit_rate_now=null', () => {
    const window: TimeWindow = { from: T0, to: T0 + 2 * HOUR, label: 'custom' };
    const r = computeCacheTrend(db.instance, window);

    expect(r.buckets).toHaveLength(3); // T0, T0+H, T0+2H
    for (const b of r.buckets) {
      expect(b.hit_rate).toBeNull();
      expect(b.savings_tokens).toBe(0);
    }
    expect(r.hit_rate_now).toBeNull();
    expect(r.savings_tokens_total).toBe(0);
  });

  it('cache_read=0, input>0 — denom>0 이므로 hit_rate=0 (null 아님)', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertPrompt('p1', T0 + 1000, { tokens_input: 1000, cache_read: 0 });
    const r = computeCacheTrend(db.instance, window);

    // denom = 1000 + 0 = 1000 > 0 → hit_rate = 0/1000 = 0
    expect(r.buckets[0].hit_rate).toBe(0);
    expect(r.hit_rate_now).toBe(0);
    expect(r.savings_tokens_total).toBe(0);
  });

  it('캐시 쓰기만 있으면 입력은 있었지만 읽기 0 → hit_rate=0 (null 아님)', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertPrompt('p1', T0 + 1000, { tokens_input: 0, cache_read: 0, cache_create: 500 });
    const r = computeCacheTrend(db.instance, window);
    expect(r.buckets[0].hit_rate).toBe(0);
    expect(r.buckets[0].savings_tokens).toBe(0);
    expect(r.hit_rate_now).toBe(0);
  });

  it('input·cache_read·cache_creation 모두 0 — denom=0 → hit_rate=null', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertPrompt('p1', T0 + 1000, { tokens_input: 0, cache_read: 0, cache_create: 0 });
    const r = computeCacheTrend(db.instance, window);
    expect(r.buckets[0].hit_rate).toBeNull();
    expect(r.hit_rate_now).toBeNull();
  });

  it('분모에 캐시 쓰기를 넣는다 — input 100 + 쓰기 100 + 읽기 200 → 0.5', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertPrompt('p1', T0 + 1000, { tokens_input: 100, cache_create: 100, cache_read: 200 });
    const r = computeCacheTrend(db.instance, window);
    expect(r.buckets[0].hit_rate).toBe(0.5);
  });
});

// =============================================================================
// 성공 케이스
// =============================================================================

describe('computeCacheTrend — 집계/최신값', () => {
  it('단일 버킷 hit_rate + savings 산출', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertPrompt('p1', T0 + 1000, { tokens_input: 100, cache_read: 200 });
    insertPrompt('p2', T0 + 2000, { tokens_input: 80, cache_read: 150 });
    const r = computeCacheTrend(db.instance, window);

    // 합산: input=180, cache_read=350 → hit_rate=350/530=0.6604(round 4) , savings=350
    expect(r.buckets[0].savings_tokens).toBe(350);
    expect(r.buckets[0].hit_rate).toBeCloseTo(0.6604, 4);
    expect(r.hit_rate_now).toBeCloseTo(0.6604, 4);
    expect(r.savings_tokens_total).toBe(350);
  });

  it('hit_rate_now는 마지막 valid 버킷에서 추출 (뒤쪽 빈 버킷 무시)', () => {
    const window: TimeWindow = { from: T0, to: T0 + 3 * HOUR, label: 'custom' };
    insertPrompt('a', T0 + 100, { tokens_input: 100, cache_read: 100 });       // bucket T0: 0.5
    insertPrompt('b', T0 + HOUR + 100, { tokens_input: 100, cache_read: 300 }); // bucket T0+H: 0.75
    // T0+2H, T0+3H 버킷은 비움 (hit_rate=null)
    const r = computeCacheTrend(db.instance, window);

    expect(r.buckets.map(b => b.hit_rate)).toEqual([0.5, 0.75, null, null]);
    // 끝에서부터 첫 non-null → T0+H 버킷의 0.75
    expect(r.hit_rate_now).toBe(0.75);
    expect(r.savings_tokens_total).toBe(400); // 100 + 300
  });

  it('여러 버킷 savings_tokens 합산', () => {
    const window: TimeWindow = { from: T0, to: T0 + 2 * HOUR, label: 'custom' };
    insertPrompt('a', T0 + 100, { tokens_input: 50, cache_read: 50 });
    insertPrompt('b', T0 + HOUR + 100, { tokens_input: 50, cache_read: 70 });
    insertPrompt('c', T0 + 2 * HOUR, { tokens_input: 50, cache_read: 30 });
    const r = computeCacheTrend(db.instance, window);

    expect(r.savings_tokens_total).toBe(150); // 50+70+30
    expect(r.buckets).toHaveLength(3);
  });

  // 4.17 P1(ADR-002 결정 4): '전체'(from 없음) = 보관 기간 전체. 예전에는 24시간으로 바뀌어 캐시 패널 '전체' 와 달랐다.
  it("'전체'(from 없음) — 기록이 없으면 지금 시간 한 칸", () => {
    const r = computeCacheTrend(db.instance, { label: 'all' });
    expect(r.buckets.length).toBe(1);
    expect(r.hit_rate_now).toBeNull();
    expect(r.savings_tokens_total).toBe(0);
  });

  it("'전체'(from 없음) — 3일 전 기록까지 기간 적중률에 들어간다", () => {
    insertPrompt('old', T0 - 72 * HOUR, { tokens_input: 100, cache_read: 0 });
    insertPrompt('new', T0, { tokens_input: 0, cache_read: 100 });
    const r = computeCacheTrend(db.instance, { label: 'all', to: T0 + 10 });
    expect(r.buckets[0].hour_ts).toBe(T0 - 72 * HOUR);
    expect(r.hit_rate_window).toBe(0.5);
    expect(r.savings_tokens_total).toBe(100);
  });
});

// =============================================================================
// 기준 — 호출마다 프록시 실측 우선, 프록시 기록이 없으면 추정 (prompt 행 제외)
// =============================================================================

describe('computeCacheTrend — 기준', () => {
  const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };

  it('prompt 행은 세지 않는다(직전 턴 값) — 훅 prompt 행만 있으면 값 없음', () => {
    insertHook(HOOK_ONLY, 'prompt', T0 + 1000, null, { tokens_input: 1000, cache_read: 9000 });
    const r = computeCacheTrend(db.instance, window);
    expect(r.hit_rate_now).toBeNull();
    expect(r.savings_tokens_total).toBe(0);
    expect(r.estimated).toBe(false);
  });

  it('프록시를 거친 호출은 실측만 — 같은 응답의 훅 행은 더하지 않는다', () => {
    insertPrompt('p1', T0 + 1000, { tokens_input: 100, cache_read: 300 });
    insertHook(SESSION, 'response', T0 + 1100, 'msg_p1', { tokens_input: 5000, cache_read: 5000 });
    const r = computeCacheTrend(db.instance, window);
    expect(r.buckets[0].hit_rate).toBe(0.75);
    expect(r.savings_tokens_total).toBe(300);
    expect(r.estimated).toBe(false);
  });

  it('프록시 기록이 없는 세션은 훅 응답·도구 행으로 추정(같은 API 응답은 한 번) + estimated', () => {
    insertHook(HOOK_ONLY, 'tool_call', T0 + 1000, 'msg_1', { tokens_input: 100, cache_read: 100 });
    insertHook(HOOK_ONLY, 'tool_call', T0 + 1001, 'msg_1', { tokens_input: 100, cache_read: 100 }); // 병렬 도구 — 같은 응답
    insertHook(HOOK_ONLY, 'response', T0 + 2000, 'msg_2', { tokens_input: 100, cache_read: 300 });
    const r = computeCacheTrend(db.instance, window);
    // input 200, cache_read 400 → 0.6667
    expect(r.buckets[0].hit_rate).toBeCloseTo(0.6667, 4);
    expect(r.savings_tokens_total).toBe(400);
    expect(r.estimated).toBe(true);
  });
});

// =============================================================================
// X3·D-9·D-21: 왼쪽 카드와 오른쪽 캐시 패널이 같은 출처·같은 정의
// =============================================================================

describe('캐시 적중률 두 곳 — 같은 기간이면 같은 값', () => {
  it('카드 큰 숫자는 기간 전체 비율(hit_rate_window) — 마지막 1시간 값이 아니다', () => {
    const window: TimeWindow = { from: T0, to: T0 + 3 * HOUR - 1, label: 'custom' };
    insertPrompt('p1', T0 + 1000, { tokens_input: 100, cache_read: 900 });            // 90%
    insertPrompt('p2', T0 + 2 * HOUR + 1000, { tokens_input: 500, cache_read: 500 }); // 50%
    const r = computeCacheTrend(db.instance, window);
    expect(r.hit_rate_now).toBe(0.5);
    expect(r.hit_rate_window).toBe(0.7); // 1400 / 2000
  });

  it('오른쪽 캐시 패널(getCacheStats)과 카드 기간 비율이 같다 — 프록시 실측·훅 추정(중복 제거)·prompt 행 제외', () => {
    const window: TimeWindow = { from: T0, to: T0 + 2 * HOUR - 1, label: 'custom' };
    insertPrompt('p1', T0 + 1000, { tokens_input: 100, cache_read: 900, cache_create: 50 });
    // 프록시 없는 세션: 같은 응답의 병렬 도구 2행 + 응답 행 → 한 번
    insertHook(HOOK_ONLY, 'tool_call', T0 + HOUR + 10, 'msg_h', { tokens_input: 10, cache_read: 300 });
    insertHook(HOOK_ONLY, 'tool_call', T0 + HOUR + 11, 'msg_h', { tokens_input: 10, cache_read: 300 });
    insertHook(HOOK_ONLY, 'response', T0 + HOUR + 12, 'msg_h', { tokens_input: 10, cache_read: 300 });
    // prompt 행(직전 턴 값)은 세지 않는다
    insertHook(HOOK_ONLY, 'prompt', T0 + HOUR + 20, null, { tokens_input: 1184, cache_read: 0 });

    const card = computeCacheTrend(db.instance, window);
    const panel = getCacheStats(db.instance, window.from, window.to);
    expect(panel.cacheReadTokens).toBe(1200);
    expect(panel.cacheCreationTokens).toBe(50);
    expect(panel.hitRate).toBe(card.hit_rate_window!);
    expect(panel.hitRate).toBe(Math.round((1200 / (110 + 50 + 1200)) * 10_000) / 10_000);
  });

  it('패널은 ms 경계 그대로 거른다 — 시간 버킷으로 넓히지 않는다', () => {
    insertPrompt('p1', T0 + 1000, { tokens_input: 100, cache_read: 100 });
    insertPrompt('p2', T0 + 40 * 60_000, { tokens_input: 0, cache_read: 800 });
    // 같은 시간 버킷이지만 p2 는 기간 밖
    expect(getCacheStats(db.instance, T0, T0 + 30 * 60_000).cacheReadTokens).toBe(100);
  });
});

// 임시 폴더 정리 — 파일 끝에 두어 다른 정리(DB 닫기) 뒤에 돈다.
afterAll(() => { rmSync(TEST_DIR, { recursive: true, force: true }); });
