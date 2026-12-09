/**
 * listMetaDocsWithUsage — 병렬 호출의 응답 토큰은 한 번만 (4.16.1, 도구 탭과 같은 규칙)
 *
 * 한 응답에서 같은 에이전트를 병렬로 3번 부르면 Agent 행 3개가 그 응답의 같은 토큰을 갖는다.
 * 메타 문서 '응답 토큰' 열은 이걸 그대로 더해 3배가 됐다. 호출 수는 3, 토큰은 응답마다 한 번.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import {
  SpyglassDatabase,
  closeDatabase,
  createSession,
  createRequest,
  listMetaDocsWithUsage,
} from '../index';

const TEST_DB_PATH = `/tmp/spyglass-meta-parallel-tokens-${Date.now()}.db`;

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
    try { require('fs').unlinkSync(TEST_DB_PATH); } catch { /* ignore */ }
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
