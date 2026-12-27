/**
 * 도구 통계 — 병렬 실행의 응답 토큰 중복 (ux-clarity 점검 D-3·A6 후속, 4.16.1)
 *
 * transcript 는 한 API 응답의 블록마다 같은 usage 를 반복해 적는다. 그래서 한 응답에서 같은 도구를 병렬로
 * 3번 실행하면 도구 행 3개가 같은 응답 토큰을 갖고, 도구 탭 토큰이 3배로 부풀었다.
 * 고친 뒤: 토큰은 (도구, 응답) 마다 한 번만 더한다. 응답 id(api_request_id)가 없는 예전 행은
 * 같은 세션 + 같은 usage 4값이면 같은 응답으로 본다(token-usage.ts 와 같은 규칙). 호출 수는 실행마다 센다.
 *
 * 4.17 P1(ADR-002 결정 4): 응답 토큰 = 4종 합(입력+출력+캐시 쓰기+읽기). 예전 기대치는 입력+출력이었다
 * (msg_A 150 → 1050, Bash 70 → 82). 저장된 tokens_total(입력+출력)은 쓰지 않는다(response-key CALL_TOKENS_COLUMN).
 */

import { describe, it, expect, beforeEach, afterEach, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SpyglassDatabase, closeDatabase, createSession, createRequest,
  getProjectToolStats, getSessionToolStats, getToolStats,
} from '../index';

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰면 상대 정리가 이쪽 DB 를 지운다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-tool-dedup-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');

describe('도구 통계 — 병렬 실행 응답 토큰은 한 번만', () => {
  let db: SpyglassDatabase;
  const now = Date.now();
  let seq = 0;
  const tool = (
    tool_name: string,
    api_request_id: string | null,
    usage: { i: number; o: number; cc?: number; cr?: number },
    session_id = 's1',
  ): void => {
    seq += 1;
    createRequest(db.instance, {
      id: `t${seq}`, session_id, timestamp: now - 60_000 + seq, type: 'tool_call',
      tool_name, tool_detail: 'x', event_type: 'tool', duration_ms: 10 * seq,
      tokens_input: usage.i, tokens_output: usage.o, tokens_total: usage.i + usage.o,
      cache_creation_tokens: usage.cc ?? 0, cache_read_tokens: usage.cr ?? 0,
      api_request_id,
    });
  };

  beforeEach(() => {
    seq = 0;
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    createSession(db.instance, { id: 's1', project_name: 'p', started_at: now - 3_600_000 });
    createSession(db.instance, { id: 's2', project_name: 'p', started_at: now - 3_600_000 });
    // 응답 A: Read 3번 병렬 + Grep 1번 — 네 행 모두 같은 응답 usage(100+50+캐시 읽기 900 = 1050).
    tool('Read', 'msg_A', { i: 100, o: 50, cr: 900 });
    tool('Read', 'msg_A', { i: 100, o: 50, cr: 900 });
    tool('Read', 'msg_A', { i: 100, o: 50, cr: 900 });
    tool('Grep', 'msg_A', { i: 100, o: 50, cr: 900 });
    // 응답 B: Read 1번.
    tool('Read', 'msg_B', { i: 20, o: 10 });
    // 예전 행(id 없음): 같은 응답의 Bash 2번 병렬(같은 usage) — 한 번만.
    tool('Bash', null, { i: 40, o: 30, cc: 5, cr: 7 });
    tool('Bash', null, { i: 40, o: 30, cc: 5, cr: 7 });
    // 다른 세션의 같은 usage 는 다른 응답이다.
    tool('Bash', null, { i: 40, o: 30, cc: 5, cr: 7 }, 's2');
    // 토큰이 모두 0 인 행은 묶지 않는다(행마다 따로 — 더해도 0).
    tool('Glob', null, { i: 0, o: 0 });
    tool('Glob', null, { i: 0, o: 0 });
  });

  afterEach(() => {
    closeDatabase();
    for (const s of ['', '-wal', '-shm']) { try { require('fs').unlinkSync(TEST_DB_PATH + s); } catch { /* ignore */ } }
  });

  const byName = <T extends { tool_name: string }>(rows: T[]): Map<string, T> =>
    new Map(rows.map((r) => [r.tool_name, r]));

  it('프로젝트 도구 탭: 토큰은 (도구, 응답)마다 한 번, 호출 수는 실행마다', () => {
    const m = byName(getProjectToolStats(db.instance, 'p'));
    expect(m.get('Read')).toMatchObject({ call_count: 4, total_tokens: 1050 + 30, avg_tokens: 540 });
    expect(m.get('Grep')).toMatchObject({ call_count: 1, total_tokens: 1050 });
    // s1 의 Bash 2행은 한 응답(82), s2 의 Bash 는 다른 응답(82).
    expect(m.get('Bash')).toMatchObject({ call_count: 3, total_tokens: 164, avg_tokens: 82 });
    expect(m.get('Glob')).toMatchObject({ call_count: 2, total_tokens: 0 });
  });

  it('프로젝트 기여도 분모도 응답마다 한 번 — msg_A 1050 + msg_B 30 + Bash 82×2 = 1244', () => {
    const m = byName(getProjectToolStats(db.instance, 'p'));
    expect(m.get('Read')!.pct_of_total_tokens).toBeCloseTo((1080 * 100) / 1244, 1);
    expect(m.get('Grep')!.pct_of_total_tokens).toBeCloseTo((1050 * 100) / 1244, 1);
  });

  it('세션 도구 통계도 같은 규칙', () => {
    const m = byName(getSessionToolStats(db.instance, 's1'));
    expect(m.get('Read')).toMatchObject({ call_count: 4, total_tokens: 1080, avg_tokens: 540 });
    expect(m.get('Bash')).toMatchObject({ call_count: 2, total_tokens: 82 });
    // s1 분모: 1050 + 30 + 82 = 1162
    expect(m.get('Read')!.pct_of_total_tokens).toBeCloseTo((1080 * 100) / 1162, 1);
  });

  it('전체 도구 통계도 같은 규칙', () => {
    const m = byName(getToolStats(db.instance, 20));
    expect(m.get('Read')).toMatchObject({ call_count: 4, total_tokens: 1080, avg_tokens: 540 });
    expect(m.get('Bash')).toMatchObject({ call_count: 3, total_tokens: 164 });
  });
});

// 임시 폴더 정리 — 파일 끝에 두어 다른 정리(DB 닫기) 뒤에 돈다.
afterAll(() => { rmSync(TEST_DIR, { recursive: true, force: true }); });
