/**
 * 토큰·캐시 출처 통일 (4.17 선행 P1, ADR-002 결정 4) — 화면마다 같은 정의로 세는지.
 *
 * 정의(token-usage.ts 와 같음): 토큰 = 입력 + 출력 + 캐시 쓰기 + 캐시 읽기.
 * 캐시 적중률 = 캐시 읽기 / (입력 + 캐시 쓰기 + 캐시 읽기) — domain/token-math.ts cacheHitRate 하나.
 *
 *  1) 도구 표·세션 도구 표·메타 문서 표의 토큰이 캐시를 포함한다(예전: 입력+출력만 → 캐시 98% 가 빠짐)
 *  2) 모델 도넛·모델별 캐시 표가 API 호출(token-usage 호출 목록)을 센다(예전: prompt 행 — 직전 턴 값)
 *  3) 캐시 적중률 식이 한 곳이고 0 분모는 null
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { createProxyRequest } from '../queries/proxy';
import { getToolStats, getSessionToolStats, getProjectToolStats } from '../queries/request/aggregate-tool';
import { listMetaDocsWithUsage } from '../queries/meta-document';
import { getModelUsageStats, getModelCacheMatrix } from '../queries/metrics/usage';
import { getCacheStats } from '../queries/request/aggregate-cache';
import { cacheHitRate } from '../domain/token-math';

const T0 = Date.UTC(2026, 11, 10, 3);
let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-token-source-'));
  db = new Database(join(dir, 'spyglass.db'));
  runMigrations(db);
  createSession(db, { id: 's1', project_name: 'p1', started_at: T0 - 60_000 });
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

/** 한 응답(msg_a)에서 도구 2개를 병렬로 부른 훅 행 — usage 는 응답 1건 몫(입력 10·출력 5·캐시 쓰기 100·읽기 1000). */
function seedToolRows(): void {
  for (const [id, tool] of [['t1', 'Read'], ['t2', 'Skill']] as const) {
    createRequest(db, {
      id, session_id: 's1', timestamp: T0 + (id === 't1' ? 0 : 1), type: 'tool_call', event_type: 'tool',
      tool_name: tool, tool_detail: tool === 'Skill' ? 'commit' : undefined,
      tokens_input: 10, tokens_output: 5, tokens_total: 15,
      cache_creation_tokens: 100, cache_read_tokens: 1000, api_request_id: 'msg_a',
    });
  }
}

describe('도구 토큰은 캐시를 포함한다', () => {
  test('도구 표(getToolStats) — 입력+출력+캐시 쓰기+읽기', () => {
    seedToolRows();
    const read = getToolStats(db, 20).find((r) => r.tool_name === 'Read');
    expect(read?.total_tokens).toBe(1115);
    expect(read?.avg_tokens).toBe(1115);
  });

  test('세션 도구 표·프로젝트 도구 표도 같은 값', () => {
    seedToolRows();
    expect(getSessionToolStats(db, 's1').find((r) => r.tool_name === 'Read')?.total_tokens).toBe(1115);
    expect(getProjectToolStats(db, 'p1').find((r) => r.tool_name === 'Read')?.total_tokens).toBe(1115);
  });

  test('메타 문서 표(Skill 사용 토큰)도 같은 값', () => {
    seedToolRows();
    const row = listMetaDocsWithUsage(db, { fromTs: T0 - 1000, toTs: T0 + 1000 }).find((r) => r.name === 'commit');
    expect(row?.total_tokens).toBe(1115);
  });
});

describe('모델 도넛·모델별 캐시 표는 API 호출을 센다', () => {
  function seedCalls(): void {
    // 프록시 실측 2건(alpha) + prompt 행 1건(직전 턴 값 — 세지 않는다)
    createProxyRequest(db, { id: 'p1', timestamp: T0, method: 'POST', path: '/v1/messages', session_id: 's1', model: 'alpha',
      tokens_input: 10, tokens_output: 5, cache_creation_tokens: 100, cache_read_tokens: 1000 });
    createProxyRequest(db, { id: 'p2', timestamp: T0 + 1, method: 'POST', path: '/v1/messages', session_id: 's1', model: 'alpha',
      tokens_input: 30, tokens_output: 5, cache_creation_tokens: 0, cache_read_tokens: 1000 });
    createRequest(db, { id: 'pr1', session_id: 's1', timestamp: T0 + 2, type: 'prompt', model: 'beta',
      tokens_input: 999, tokens_total: 999 });
  }

  test('도넛: 호출 수·4종 합·사용량, prompt 행은 세지 않는다', () => {
    seedCalls();
    const rows = getModelUsageStats(db, T0 - 1000, T0 + 1000);
    expect(rows).toEqual([{ model: 'alpha', request_count: 2, total_tokens: 2150, avg_tokens: 1075, weight: 415 }]);
  });

  test('도넛: 프로젝트 범위', () => {
    seedCalls();
    expect(getModelUsageStats(db, T0 - 1000, T0 + 1000, 'p1').map((r) => r.model)).toEqual(['alpha']);
    expect(getModelUsageStats(db, T0 - 1000, T0 + 1000, 'nope')).toEqual([]);
  });

  test('모델별 캐시 표: 같은 호출 목록의 입력·캐시', () => {
    seedCalls();
    expect(getModelCacheMatrix(db, T0 - 1000, T0 + 1000)).toEqual([
      { model: 'alpha', total_input: 40, cache_read: 2000, cache_create: 100 },
    ]);
  });

  test('모델별 캐시 적중률과 오른쪽 캐시 패널 적중률이 같은 기간에 같다', () => {
    seedCalls();
    const m = getModelCacheMatrix(db, T0 - 1000, T0 + 1000)[0];
    expect(cacheHitRate(m.total_input, m.cache_create, m.cache_read)).toBe(getCacheStats(db, T0 - 1000, T0 + 1000).hitRate);
  });
});

describe('cacheHitRate — 식 한 곳', () => {
  test('읽기 / (입력 + 쓰기 + 읽기), 소수 넷째 자리', () => {
    expect(cacheHitRate(40, 100, 2000)).toBe(0.9346);
  });
  test('분모 0 이면 null', () => {
    expect(cacheHitRate(0, 0, 0)).toBeNull();
  });
});
