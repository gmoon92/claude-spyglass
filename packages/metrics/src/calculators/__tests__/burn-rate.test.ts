/**
 * burn-rate.test.ts — computeBurnRate 테스트 (좌하단 24시간 토큰 카드).
 *
 * @description
 *   ux-clarity A6 결정: 토큰 = 프록시 실측(proxy_requests, API 호출 1건 = 1행) 기준, 캐시 포함 전체.
 *   프록시를 거치지 않은 세션은 훅 행으로 추정하고 estimated 로 알린다(storage token-usage.ts).
 *
 *   재현한 버그(예전 getBurnRateBuckets): prompt 행 tokens_total 만 셌다.
 *    - prompt 행 usage 는 그 프롬프트가 아니라 직전 턴 마지막 호출 값이고, 캐시·도구 호출 토큰이 빠졌다.
 *
 *   계산기 몫: (1) fillHourSlots 빈 슬롯 0채움 (2) 24h 전 동시각 비교 (3) delta_pct 산출.
 *   결정성을 위해 Date.now()에 의존하지 않도록 window.from/window.to를 명시한다.
 */

import { afterEach, beforeEach, describe, expect, it, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, closeDatabase, createSession, createRequest, createProxyRequest } from '@spyglass/storage';
import { computeBurnRate } from '../burn-rate';
import type { TimeWindow } from '../../_shared';

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰면 상대 정리가 이쪽 DB 를 지운다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-burn-rate-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');
const HOUR = 3_600_000;
// 2026-05-16 04:00:00 UTC — 정확히 hour 경계 (T0 % HOUR === 0)
const T0 = 1778904000000;
const SESSION = 'burn-sess';
const HOOK_ONLY = 'burn-hook-only';

let db: SpyglassDatabase;

beforeEach(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: SESSION, project_name: 'burn', started_at: T0 - 48 * HOUR });
  createSession(db.instance, { id: HOOK_ONLY, project_name: 'burn', started_at: T0 - 48 * HOUR });
});

afterEach(() => {
  closeDatabase();
  for (const ext of ['', '-wal', '-shm']) {
    try { require('fs').unlinkSync(TEST_DB_PATH + ext); } catch {}
  }
});

/** 프록시 실측 API 호출 1건. tokens 는 입력·출력·캐시쓰기·캐시읽기로 나눠 넣어 캐시 포함 합산을 확인한다. */
function insertPrompt(id: string, timestamp: number, tokens: number): void {
  const q = Math.floor(tokens / 4);
  createProxyRequest(db.instance, {
    id, timestamp, method: 'POST', path: '/v1/messages', status_code: 200, model: 'fx',
    tokens_input: q, tokens_output: q, cache_creation_tokens: q, cache_read_tokens: tokens - 3 * q,
    session_id: SESSION, api_request_id: `msg_${id}`,
  });
}

/** 프록시 기록이 없는 세션의 훅 행. */
function insertHook(id: string, timestamp: number, type: 'prompt' | 'tool_call' | 'response', msg: string | null, tokens: number): void {
  createRequest(db.instance, {
    id, session_id: HOOK_ONLY, timestamp, type, model: 'fx',
    event_type: type === 'prompt' ? 'prompt' : type === 'tool_call' ? 'tool' : 'assistant_response',
    tool_name: type === 'tool_call' ? 'Bash' : undefined, api_request_id: msg,
    tokens_input: 0, tokens_output: tokens, tokens_total: tokens,
  });
}

// =============================================================================
// 엣지 / 실패 케이스 먼저
// =============================================================================

describe('computeBurnRate — 엣지/경계', () => {
  it('데이터 0건 — 빈 슬롯만, current_total=0, delta_pct=null', () => {
    const window: TimeWindow = { from: T0, to: T0 + 2 * HOUR, label: 'custom' };
    const r = computeBurnRate(db.instance, window);

    // fillHourSlots: startSlot=floor(T0/HOUR)*HOUR=T0, endSlot=floor((T0+2H)/HOUR)*HOUR=T0+2H
    expect(r.buckets).toHaveLength(3);
    expect(r.buckets.map(b => b.hour_ts)).toEqual([T0, T0 + HOUR, T0 + 2 * HOUR]);
    for (const b of r.buckets) {
      expect(b.tokens).toBe(0);
      expect(b.requests).toBe(0);
    }
    expect(r.current_total).toBe(0);
    expect(r.yesterday_same_window).toBe(0);
    expect(r.delta_pct).toBeNull();
    expect(r.estimated).toBe(false);
  });

  it('오늘 데이터 있고 어제 0건 — delta_pct=null (어제 0 → 비교 의미 없음)', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertPrompt('p1', T0 + 1000, 500);
    const r = computeBurnRate(db.instance, window);

    expect(r.current_total).toBe(500);
    expect(r.yesterday_same_window).toBe(0);
    expect(r.delta_pct).toBeNull();
  });

  it('prompt 행은 직전 턴 값이라 세지 않는다', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertHook('h-prompt', T0 + 1000, 'prompt', null, 9999);
    const r = computeBurnRate(db.instance, window);
    expect(r.current_total).toBe(0);
  });

  it('프록시 없는 세션은 훅 응답을 추정으로 세고, 병렬 도구 행의 같은 응답은 한 번만 센다', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertPrompt('p1', T0 + 500, 200);
    insertHook('h-t1', T0 + 1000, 'tool_call', 'msg_par', 300);
    insertHook('h-t2', T0 + 1001, 'tool_call', 'msg_par', 300);
    insertHook('h-r', T0 + 2000, 'response', 'msg_end', 100);
    const r = computeBurnRate(db.instance, window);
    expect(r.current_total).toBe(200 + 300 + 100);
    expect(r.buckets[0].requests).toBe(3);
    expect(r.estimated).toBe(true);
    expect(r.estimated_tokens).toBe(400);
  });
});

// =============================================================================
// 성공 케이스 다양화
// =============================================================================

describe('computeBurnRate — 집계/버킷', () => {
  it('같은 버킷 내 여러 prompt 합산', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertPrompt('p1', T0 + 1000, 100);
    insertPrompt('p2', T0 + 2000, 250);
    insertPrompt('p3', T0 + 3000, 50);
    const r = computeBurnRate(db.instance, window);

    expect(r.buckets).toHaveLength(2); // T0, T0+H
    expect(r.buckets[0]).toEqual({ hour_ts: T0, tokens: 400, requests: 3 });
    expect(r.buckets[1]).toEqual({ hour_ts: T0 + HOUR, tokens: 0, requests: 0 });
    expect(r.current_total).toBe(400);
  });

  it('여러 버킷 분산 + 중간 빈 버킷 0채움', () => {
    const window: TimeWindow = { from: T0, to: T0 + 3 * HOUR, label: 'custom' };
    insertPrompt('p0', T0 + 100, 100);          // bucket T0
    // T0+H 버킷은 비움
    insertPrompt('p2', T0 + 2 * HOUR + 100, 300); // bucket T0+2H
    // p3는 정확히 경계 toMs=T0+3H. 현재 동작 고정: 필터 timestamp<=toMs 이므로 포함됨.
    insertPrompt('p3', T0 + 3 * HOUR, 400);       // bucket T0+3H (경계 포함)
    const r = computeBurnRate(db.instance, window);

    expect(r.buckets.map(b => b.tokens)).toEqual([100, 0, 300, 400]);
    expect(r.buckets.map(b => b.requests)).toEqual([1, 0, 1, 1]);
    expect(r.current_total).toBe(800);
  });

  it('어제 동시각 비교 + delta_pct 산출 (증가)', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    // 어제(정확히 24h 전) 윈도우: T0-24H .. T0+H-24H
    insertPrompt('y1', T0 - 24 * HOUR + 1000, 1000); // yesterday 합 1000
    // 오늘: 1500
    insertPrompt('t1', T0 + 1000, 1500);
    const r = computeBurnRate(db.instance, window);

    expect(r.current_total).toBe(1500);
    expect(r.yesterday_same_window).toBe(1000);
    // (1500-1000)/1000 = 0.5 → 50.0%, round(0.5*1000)/10 = 50
    expect(r.delta_pct).toBe(50);
  });

  it('어제 대비 감소 → 음수 delta_pct', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertPrompt('y1', T0 - 24 * HOUR + 1000, 1000);
    insertPrompt('t1', T0 + 1000, 250);
    const r = computeBurnRate(db.instance, window);

    expect(r.yesterday_same_window).toBe(1000);
    expect(r.current_total).toBe(250);
    // (250-1000)/1000 = -0.75 → -75.0
    expect(r.delta_pct).toBe(-75);
  });

  it('오늘=어제 동일 → delta_pct=0', () => {
    const window: TimeWindow = { from: T0, to: T0 + HOUR, label: 'custom' };
    insertPrompt('y1', T0 - 24 * HOUR + 1000, 800);
    insertPrompt('t1', T0 + 1000, 800);
    const r = computeBurnRate(db.instance, window);
    expect(r.delta_pct).toBe(0);
  });

  // 4.17 P1(ADR-002 결정 4): '전체'(from 없음) = 보관 기간 전체. 예전에는 24시간으로 바뀌어 대시보드 '전체' 와 달랐다.
  it("'전체'(from 없음) — 기록이 없으면 지금 시간 한 칸, 비교 없음", () => {
    const r = computeBurnRate(db.instance, { label: 'all' });
    expect(r.buckets.length).toBe(1);
    expect(r.current_total).toBe(0);
    expect(r.delta_pct).toBeNull();
  });

  it("'전체'(from 없음) — 3일 전 기록부터 지금까지 모두 센다, 어제 비교는 하지 않는다", () => {
    insertPrompt('old', T0 - 72 * HOUR, 400);
    insertPrompt('new', T0, 100);
    const r = computeBurnRate(db.instance, { label: 'all', to: T0 + 10 });
    expect(r.current_total).toBe(500);
    expect(r.buckets[0].hour_ts).toBe(T0 - 72 * HOUR);
    expect(r.buckets.length).toBe(73);
    expect(r.yesterday_same_window).toBe(0);
    expect(r.delta_pct).toBeNull();
  });
});

// 임시 폴더 정리 — 파일 끝에 두어 다른 정리(DB 닫기) 뒤에 돈다.
afterAll(() => { rmSync(TEST_DIR, { recursive: true, force: true }); });
