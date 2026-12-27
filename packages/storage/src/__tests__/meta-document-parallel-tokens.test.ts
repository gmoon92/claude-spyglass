/**
 * listMetaDocsWithUsage — 병렬 호출의 응답 토큰은 한 번만 (4.16.1, 도구 탭과 같은 규칙)
 *
 * 한 응답에서 같은 에이전트를 병렬로 3번 부르면 Agent 행 3개가 그 응답의 같은 토큰을 갖는다.
 * 메타 문서 '응답 토큰' 열은 이걸 그대로 더해 3배가 됐다. 호출 수는 3, 토큰은 응답마다 한 번.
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
  listMetaDocsWithUsage,
} from '../index';

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰면 상대 정리가 이쪽 DB 를 지운다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-meta-parallel-tokens-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');

describe('listMetaDocsWithUsage — 병렬 호출 응답 토큰', () => {
  let db: SpyglassDatabase;
  const now = Date.now();
  let seq = 0;
  const agent = (detail: string, apiRequestId: string | null, i: number, o: number, session = 's1'): void => {
    seq += 1;
    createRequest(db.instance, {
      id: `a${seq}`, session_id: session, timestamp: now - 60_000 + seq, type: 'tool_call',
      tool_name: 'Agent', tool_detail: detail, tool_use_id: `tu-${seq}`, event_type: 'tool',
      tokens_input: i, tokens_output: o, tokens_total: i + o, duration_ms: 5, api_request_id: apiRequestId,
    });
  };

  beforeEach(() => {
    seq = 0;
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    createSession(db.instance, { id: 's1', project_name: 'p', started_at: now - 3_600_000 });
    // 응답 A 에서 Explore 3번 병렬 + 응답 B 에서 1번.
    agent('Explore', 'msg_A', 100, 50);
    agent('Explore', 'msg_A', 100, 50);
    agent('Explore', 'msg_A', 100, 50);
    agent('Explore', 'msg_B', 20, 10);
    // id 없는 예전 행: 같은 응답(같은 usage) 2번 병렬.
    agent('Plan', null, 40, 30);
    agent('Plan', null, 40, 30);
  });

  afterEach(() => {
    closeDatabase();
    for (const s of ['', '-wal', '-shm']) { try { require('fs').unlinkSync(TEST_DB_PATH + s); } catch { /* ignore */ } }
  });

  it('호출 수는 실행마다, 토큰은 응답마다 한 번', () => {
    const rows = listMetaDocsWithUsage(db.instance, {});
    const explore = rows.find((r) => r.name === 'Explore')!;
    const plan = rows.find((r) => r.name === 'Plan')!;
    expect(explore).toMatchObject({ invocations: 4, total_tokens: 150 + 30 });
    expect(plan).toMatchObject({ invocations: 2, total_tokens: 70 });
  });

  it('프로젝트·기간 필터가 있어도 같은 규칙', () => {
    const rows = listMetaDocsWithUsage(db.instance, { project: 'p', fromTs: now - 120_000, toTs: now });
    expect(rows.find((r) => r.name === 'Explore')).toMatchObject({ invocations: 4, total_tokens: 180 });
  });
});

// 같은 '응답 토큰' 이름인 도구 탭은 토큰을 정확히 읽은(high) 행만 더한다 — 메타 문서도 같은 규칙.
describe('listMetaDocsWithUsage — 응답 토큰은 high 만(도구 탭과 같은 규칙)', () => {
  let db: SpyglassDatabase;
  const now = Date.now();
  const add = (id: string, apiRequestId: string, confidence: 'high' | 'low' | 'error', i: number, o: number): void => {
    createRequest(db.instance, {
      id, session_id: 's1', timestamp: now - 60_000, type: 'tool_call',
      tool_name: 'Skill', tool_detail: 'commit', tool_use_id: `tu-${id}`, event_type: 'tool',
      tokens_input: i, tokens_output: o, tokens_total: i + o, tokens_confidence: confidence,
      duration_ms: 5, api_request_id: apiRequestId,
    });
  };

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    createSession(db.instance, { id: 's1', project_name: 'p', started_at: now - 3_600_000 });
    add('h1', 'msg_H', 'high', 100, 50);
    add('l1', 'msg_L', 'low', 999, 1);
    add('e1', 'msg_E', 'error', 500, 0);
  });

  afterEach(() => {
    closeDatabase();
    for (const s of ['', '-wal', '-shm']) { try { require('fs').unlinkSync(TEST_DB_PATH + s); } catch { /* ignore */ } }
  });

  it('low·error 행은 호출 수에는 들어가고 토큰에는 들어가지 않는다', () => {
    const commit = listMetaDocsWithUsage(db.instance, {}).find((r) => r.name === 'commit')!;
    expect(commit).toMatchObject({ invocations: 3, total_tokens: 150 });
  });
});

// 임시 폴더 정리 — 파일 끝에 두어 다른 정리(DB 닫기) 뒤에 돈다.
afterAll(() => { rmSync(TEST_DIR, { recursive: true, force: true }); });
