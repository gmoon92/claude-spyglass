/**
 * stats-aggregation 통합 테스트.
 *
 * 시나리오:
 *  1) fixture 기반 절대 비교 — 고정 requests 6건 INSERT → 트리거가 stats_hourly에 정확히
 *     누적 → stats_hourly 캐시 합이 expected 값과 일치 (ADR-006 BLOCKER 해소)
 *  2) 응답 shape 보존 — CacheStats 인터페이스 모든 키 존재 + 타입 일치
 *  3) pre→tool 머지 시나리오 — stats가 정확히 보정됨
 *
 * getCacheStats 는 이제 stats_hourly 가 아니라 토큰 단일 출처(token-usage.ts)를 쓴다(ux-clarity D-9·X3).
 * 그래서 트리거 누적 검사는 stats_hourly 를 직접 합해(hourlyCache) 확인한다.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SpyglassDatabase,
  closeDatabase,
  createSession,
  createRequest,
  getCacheStats,
} from '../index';

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰면 상대 정리가 이쪽 DB 를 지운다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-stats-int-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');

/** stats_hourly 캐시 합(예전 getCacheStats 의 출처) — 트리거 누적 검사용. */
function hourlyCache(db: SpyglassDatabase): { input: number; read: number; creation: number } {
  const r = db.instance.query(`
    SELECT COALESCE(SUM(tokens_input),0) AS input, COALESCE(SUM(cache_read_tokens),0) AS read,
           COALESCE(SUM(cache_creation_tokens),0) AS creation
    FROM stats_hourly WHERE type IN ('prompt','tool_call','response')
  `).get() as { input: number; read: number; creation: number };
  return r;
}

// 2026-05-16 04:00 UTC, 같은 hour bucket 안에 fixture 데이터 6건
const T0 = 1778904000000;

describe('stats-aggregation 통합', () => {
  let db: SpyglassDatabase;
  let sessionId: string;

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    sessionId = crypto.randomUUID();
    createSession(db.instance, {
      id: sessionId,
      project_name: 'stats-int',
      started_at: T0,
    });

    // Fixture 6건 (모두 같은 hour bucket T0)
    // prompt × 2, response × 2, tool_call(event_type=tool) × 2
    createRequest(db.instance, {
      id: 'p1', session_id: sessionId, timestamp: T0, type: 'prompt',
      model: 'fx', tokens_input: 100, tokens_output: 0,
      cache_creation_tokens: 50, cache_read_tokens: 200,
    });
    createRequest(db.instance, {
      id: 'p2', session_id: sessionId, timestamp: T0 + 1000, type: 'prompt',
      model: 'fx', tokens_input: 80,
      cache_read_tokens: 150,
    });
    createRequest(db.instance, {
      id: 'r1', session_id: sessionId, timestamp: T0 + 2000, type: 'response',
      model: 'fx', tokens_input: 0, tokens_output: 300,
    });
    createRequest(db.instance, {
      id: 'r2', session_id: sessionId, timestamp: T0 + 3000, type: 'response',
      model: 'fx', tokens_input: 0, tokens_output: 500,
      cache_creation_tokens: 100,
    });
    createRequest(db.instance, {
      id: 't1', session_id: sessionId, timestamp: T0 + 4000, type: 'tool_call',
      event_type: 'tool', model: 'fx', tokens_input: 20, tokens_output: 40,
      cache_read_tokens: 60,
    });
    createRequest(db.instance, {
      id: 't2', session_id: sessionId, timestamp: T0 + 5000, type: 'tool_call',
      event_type: 'tool', model: 'fx', tokens_input: 10, tokens_output: 25,
      cache_read_tokens: 40,
    });
  });

  afterEach(() => {
    closeDatabase();
    for (const ext of ['', '-wal', '-shm']) {
      try { require('fs').unlinkSync(TEST_DB_PATH + ext); } catch {}
    }
  });

  it('stats_hourly 트리거 누적: fixture 절대값 비교', () => {
    // 분자: cache_read = 200 + 150 + 60 + 40 = 450
    //                   (cache_creation도 분모이지만 분자 아님)
    // 분모: tokens_input + cache_read + cache_creation
    //       = (100+80+0+0+20+10) + 450 + (50+0+0+100+0+0)
    //       = 210 + 450 + 150 = 810
    const h = hourlyCache(db);
    expect(h).toEqual({ input: 210, read: 450, creation: 150 });
  });

  it('CacheStats 인터페이스 shape 보존', () => {
    const stats = getCacheStats(db.instance);
    const keys = Object.keys(stats).sort();
    expect(keys).toEqual([
      'cacheCreationTokens',
      'cacheReadTokens',
      'hitRate',
      'savingsRate',
      'savingsTokens',
    ]);
    // 타입 확인
    expect(typeof stats.hitRate).toBe('number');
    expect(typeof stats.cacheReadTokens).toBe('number');
    expect(typeof stats.cacheCreationTokens).toBe('number');
    expect(typeof stats.savingsTokens).toBe('number');
    expect(typeof stats.savingsRate).toBe('number');
  });

  it('pre→tool 머지: 트리거가 stats를 정확히 보정', () => {
    // 새 pre_tool INSERT → 트리거 skip
    createRequest(db.instance, {
      id: 'merge-x', session_id: sessionId, timestamp: T0 + 6000,
      type: 'tool_call', event_type: 'pre_tool', model: 'fx',
    });
    const beforeMerge = hourlyCache(db);

    // pre_tool → tool UPDATE
    db.instance.prepare(
      `UPDATE requests SET event_type='tool', tokens_input=?, tokens_output=?, cache_read_tokens=? WHERE id=?`
    ).run(15, 30, 25, 'merge-x');

    const afterMerge = hourlyCache(db);
    // merge로 cache_read +25, input +15
    expect(afterMerge.read - beforeMerge.read).toBe(25);
    expect(afterMerge.input - beforeMerge.input).toBe(15);
  });

  it('rebuild-stats가 트리거 누적 결과와 동일', () => {
    const beforeRebuild = hourlyCache(db);

    // rebuild-stats 효과: stats_hourly 절단 후 재집계
    const { rebuildStatsHourly } = require('../queries/stats/build-aggregate');
    db.instance.transaction(() => {
      rebuildStatsHourly(db.instance, { truncate: true });
    })();

    const afterRebuild = hourlyCache(db);
    // 트리거로 만든 결과와 백필 결과가 정확히 일치해야 함
    expect(afterRebuild).toEqual(beforeRebuild);
  });
});

// 임시 폴더 정리 — 파일 끝에 두어 다른 정리(DB 닫기) 뒤에 돈다.
afterAll(() => { rmSync(TEST_DIR, { recursive: true, force: true }); });
