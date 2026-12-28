/**
 * W-1 — pre_tool / post_tool 머지 race & 중복 시나리오
 * (structured-coalescing-feather Plan §10.1 P0-3 보강).
 *
 * 검증 목적:
 *  - 정상 순서 (pre → post) UPDATE 머지가 single row 결과.
 *  - PostToolUse 가 PreToolUse 보다 먼저 도착 (out-of-order) — pre 매칭 실패로 일반 INSERT 분기.
 *  - 동일 tool_use_id 의 중복 PreToolUse·PostToolUse — 몇 번 와도 한 행, 첫 값 고정.
 *
 * 본 테스트는 saveRequest 동작을 직접 호출해 시나리오별 결과 행 수와 event_type 정합성을 검증.
 * persist.ts 변경 시 머지 정책 회귀가 즉시 빨강.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import type { Database } from 'bun:sqlite';
import {
  RECOUNT_KINDS,
  SpyglassDatabase,
  createSession,
  drainRecountQueue,
  getProjectToolStats,
  getRequestById,
} from '@spyglass/storage';
import { persistSubagentChildren, saveRequest } from '../persist';
import type { NormalizedHookPayload } from '../types';

/** ACTIVE_REQUEST_FILTER_SQL 우회 — 본 테스트는 pre_tool 행도 검증해야 함. */
function fetchAllRows(inst: Database, sessionId: string) {
  return inst.query(
    'SELECT id, event_type, tool_use_id, tokens_total, duration_ms FROM requests WHERE session_id = ? ORDER BY timestamp ASC',
  ).all(sessionId) as Array<{
    id: string;
    event_type: string | null;
    tool_use_id: string | null;
    tokens_total: number;
    duration_ms: number;
  }>;
}

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = `/tmp/spyglass-persist-race-${SUFFIX}.db`;

function makePayload(opts: Partial<NormalizedHookPayload> & {
  id: string;
  session_id: string;
  event_type: 'pre_tool' | 'tool';
  tool_use_id: string;
}): NormalizedHookPayload {
  return {
    id: opts.id,
    session_id: opts.session_id,
    project_name: opts.project_name ?? 'race-test',
    timestamp: opts.timestamp ?? Date.now(),
    event_type: opts.event_type,
    request_type: 'tool_call',
    tool_name: opts.tool_name ?? 'Bash',
    tool_detail: opts.tool_detail ?? 'ls',
    tokens_input: opts.tokens_input ?? 0,
    tokens_output: opts.tokens_output ?? 0,
    tokens_total: opts.tokens_total ?? 0,
    duration_ms: opts.duration_ms ?? 0,
    payload: JSON.stringify({ tool_use_id: opts.tool_use_id }),
    source: opts.source ?? 'test',
    cache_creation_tokens: 0,
    cache_read_tokens: 0,
    tokens_confidence: 'high',
    tokens_source: 'transcript',
  };
}

describe('persist W-1 — pre/post merge race & 중복', () => {
  let db: SpyglassDatabase;
  let sessionId: string;
  const now = Date.now() - 60_000;

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    sessionId = crypto.randomUUID();
    createSession(db.instance, {
      id: sessionId,
      project_name: 'race-test',
      started_at: now - 30_000,
    });
  });
  afterEach(() => {
    try { db.close(); } catch {}
    for (const suffix of ['', '-wal', '-shm']) {
      try { require('fs').unlinkSync(TEST_DB_PATH + suffix); } catch {}
    }
  });

  it('정상 순서 — pre → post 머지: 행 1개, event_type=tool, savedId=pre 행', () => {
    const tuid = 'tu-race-normal';
    const pre = makePayload({
      id: 'pre-1', session_id: sessionId, event_type: 'pre_tool',
      tool_use_id: tuid, timestamp: now,
    });
    const post = makePayload({
      id: 'post-1', session_id: sessionId, event_type: 'tool',
      tool_use_id: tuid, timestamp: now + 1000,
      tokens_input: 10, tokens_output: 20, tokens_total: 30, duration_ms: 500,
    });

    const r1 = saveRequest(db.instance, pre);
    expect(r1.saved).toBe(true);
    expect(r1.wasUpsert).toBe(false);

    const r2 = saveRequest(db.instance, post);
    expect(r2.saved).toBe(true);
    expect(r2.wasUpsert).toBe(true);
    expect(r2.savedId).toBe('pre-1');

    const rows = fetchAllRows(db.instance, sessionId);
    expect(rows.length).toBe(1);
    expect(rows[0].id).toBe('pre-1');
    expect(rows[0].event_type).toBe('tool');
    expect(rows[0].tokens_total).toBe(30);
    expect(rows[0].duration_ms).toBe(500);
  });

  it('out-of-order — post 먼저 도착: tool 행 INSERT, 늦은 pre 는 멱등 흡수', () => {
    // PostToolUse 가 PreToolUse 보다 먼저 도착하는 race.
    // consistency-hardening P0.1: post-first 는 'tool' 행을 정상 INSERT 하고, 뒤늦게 도착한
    // PreToolUse 는 이미 'tool' 행이 있으므로 중복 행을 만들지 않고 흡수(duplicate)된다.
    // 결과: 같은 tool_use_id 의 단일 'tool' 행 (첫 값 고정).
    const tuid = 'tu-race-ooo';
    const post = makePayload({
      id: 'post-ooo', session_id: sessionId, event_type: 'tool',
      tool_use_id: tuid, timestamp: now + 1000,
      tokens_total: 50, duration_ms: 200,
    });
    const pre = makePayload({
      id: 'pre-ooo', session_id: sessionId, event_type: 'pre_tool',
      tool_use_id: tuid, timestamp: now,
    });

    const r1 = saveRequest(db.instance, post);
    expect(r1.saved).toBe(true);
    expect(r1.wasUpsert).toBe(false);  // post-first 최초 → 일반 INSERT

    const r2 = saveRequest(db.instance, pre);
    expect(r2.saved).toBe(true);
    expect(r2.wasUpsert).toBe(false);
    expect(r2.duplicate).toBe(true);     // 이미 'tool' 행 존재 → pre 흡수(새 행 미생성)
    expect(r2.savedId).toBe('post-ooo'); // 흡수 대상은 기존 'tool' 행

    // 단일 'tool' 행만 남는다 — 늦은 pre 는 중복 행을 만들지 않음.
    const rows = fetchAllRows(db.instance, sessionId);
    expect(rows.length).toBe(1);
    expect(rows[0].id).toBe('post-ooo');
    expect(rows[0].event_type).toBe('tool');
    expect(rows[0].tokens_total).toBe(50);
  });

  it('훅이 두 번 돌아 pre 와 post 가 두 번씩 와도 한 행이고 첫 값을 지킨다', () => {
    const tuid = 'tu-race-dup-pre';
    const event = (id: string, event_type: 'pre_tool' | 'tool', at: number, tokens_total = 0) => saveRequest(db.instance, makePayload({
      id, session_id: sessionId, event_type, tool_use_id: tuid, timestamp: now + at, tokens_total,
    }));

    expect(event('pre-dup-1', 'pre_tool', 0)).toEqual({ saved: true, wasUpsert: false });
    expect(event('pre-dup-2', 'pre_tool', 1)).toEqual({ saved: true, wasUpsert: false, savedId: 'pre-dup-1', duplicate: true });
    expect(event('post-dup-1', 'tool', 500, 50)).toEqual({ saved: true, wasUpsert: true, savedId: 'pre-dup-1' });
    expect(event('post-dup-2', 'tool', 501, 70)).toEqual({ saved: true, wasUpsert: false, savedId: 'pre-dup-1', duplicate: true });

    const rows = fetchAllRows(db.instance, sessionId);
    expect(rows.map((r) => [r.id, r.event_type, r.tokens_total])).toEqual([['pre-dup-1', 'tool', 50]]);
  });

  it('중복 PostToolUse — 두 번째 post 는 멱등 흡수, 단일 행 + 첫 값 고정', () => {
    // 첫 post 가 pre 행을 'tool' 로 머지. 두 번째 post 가 도착하면 pre 매칭은 실패하지만
    // (event_type='tool'), consistency-hardening P0.1 에 따라 이미 'tool' 행이 있으므로
    // 새 행을 만들지 않고 흡수(duplicate)한다 — 첫 값 고정(정책 b), 토큰 이중 누적 방지.
    const tuid = 'tu-race-dup-post';
    const pre = makePayload({
      id: 'pre-2', session_id: sessionId, event_type: 'pre_tool',
      tool_use_id: tuid, timestamp: now,
    });
    const post1 = makePayload({
      id: 'post-2a', session_id: sessionId, event_type: 'tool',
      tool_use_id: tuid, timestamp: now + 1000,
      tokens_total: 50,
    });
    const post2 = makePayload({
      id: 'post-2b', session_id: sessionId, event_type: 'tool',
      tool_use_id: tuid, timestamp: now + 2000,
      tokens_total: 70,
    });

    saveRequest(db.instance, pre);
    const r1 = saveRequest(db.instance, post1);
    expect(r1.wasUpsert).toBe(true);
    expect(r1.savedId).toBe('pre-2');

    const r2 = saveRequest(db.instance, post2);
    expect(r2.saved).toBe(true);
    // 두 번째 post 는 기존 'tool' 행으로 흡수 — 새 행 미생성.
    expect(r2.wasUpsert).toBe(false);
    expect(r2.duplicate).toBe(true);
    expect(r2.savedId).toBe('pre-2');

    const rows = fetchAllRows(db.instance, sessionId)
      .filter(r => r.tool_use_id === tuid);
    // 단일 행만 — pre-2 가 첫 post 로 머지된 상태로 고정.
    expect(rows.length).toBe(1);
    expect(rows[0].id).toBe('pre-2');
    expect(rows[0].event_type).toBe('tool');
    // 첫 post 값(50) 고정 — 두 번째 post(70)는 무시.
    expect(rows[0].tokens_total).toBe(50);
  });

  describe('먼저 온 쪽이 모르는 칸', () => {
    const tuid = 'tu-fill';
    const post = (id: string, more: Partial<NormalizedHookPayload> = {}, response: unknown = 'done') => ({
      ...makePayload({ id, session_id: sessionId, event_type: 'tool', tool_use_id: tuid, timestamp: now }),
      payload: JSON.stringify({ tool_use_id: tuid, ...(response === undefined ? {} : { tool_response: response }) }),
      ...more,
    });
    const TOKENS = { tokens_input: 10, tokens_output: 20, tokens_total: 30, cache_creation_tokens: 40, cache_read_tokens: 50 };
    const stored = () => getRequestById(db.instance, 'first');
    /** 모델 호출의 시간 합계 — [모델, 토큰 합] */
    const hours = () => {
      while (drainRecountQueue(db.instance, RECOUNT_KINDS) > 0);
      return db.instance.query(`SELECT model, SUM(tokens_input + tokens_output + cache_creation_tokens + cache_read_tokens) AS tokens
        FROM usage_by_session_hour GROUP BY model`).all();
    };

    it('토큰 없는 사본이 먼저 와도 나중 행의 토큰·모델·걸린 시간·결과가 남고 합계도 따라온다', () => {
      saveRequest(db.instance, { ...post('first', { tokens_confidence: 'error' }), payload: JSON.stringify({ tool_use_id: tuid }) });
      hours();
      const later = post('second', { ...TOKENS, model: 'opus', duration_ms: 700, transcript_message_id: 'msg_1' });
      expect(saveRequest(db.instance, later)).toEqual({ saved: true, wasUpsert: false, savedId: 'first', duplicate: true, filled: true });

      expect(fetchAllRows(db.instance, sessionId)).toHaveLength(1);
      expect(stored()).toMatchObject({ ...TOKENS, model: 'opus', duration_ms: 700, tokens_confidence: 'high', api_request_id: 'msg_1', payload: later.payload });
      expect(hours()).toEqual([{ model: 'opus', tokens: 120 }]);
      expect(getProjectToolStats(db.instance, null)[0]).toMatchObject({ call_count: 1, total_tokens: 120, p50_duration_ms: 700 });
      expect(db.instance.query('SELECT total_tokens FROM sessions WHERE id = ?').get(sessionId)).toEqual({ total_tokens: 120 });
      // 같은 것이 또 오면 바꿀 것이 없다.
      expect(saveRequest(db.instance, later)).toEqual({ saved: true, wasUpsert: false, savedId: 'first', duplicate: true });
    });

    it('있던 값은 빈 값으로도 다른 값으로도 덮지 않고, 토큰 칸을 섞지 않는다', () => {
      const first = post('first', { ...TOKENS, cache_read_tokens: 0, model: 'opus', duration_ms: 700 }, 'kept');
      saveRequest(db.instance, first);
      for (const later of [post('b', {}, undefined), post('c', { ...TOKENS, tokens_input: 99, model: 'haiku', duration_ms: 1 }, 'other')]) {
        expect(saveRequest(db.instance, later)).toEqual({ saved: true, wasUpsert: false, savedId: 'first', duplicate: true });
      }
      expect(stored()).toMatchObject({ ...TOKENS, cache_read_tokens: 0, model: 'opus', duration_ms: 700, payload: first.payload });
    });

    describe('서브에이전트 기록에서 온 같은 호출', () => {
      const fromTranscript = () => persistSubagentChildren(db.instance, [{
        toolUseId: tuid, toolName: 'Bash', toolInput: { command: 'ls' }, timestampMs: now, model: 'opus',
        tokensInput: 10, tokensOutput: 20, cacheCreationTokens: 40, cacheReadTokens: 50, parentToolUseId: null,
      }], { parentToolUseId: 'agent-1', sessionId });

      it('토큰 없이 끝난 행을 채운다', () => {
        saveRequest(db.instance, post('first', { duration_ms: 700 }));
        expect(fromTranscript()).toEqual({ inserted: 0, backfilled: 1 });
        expect(stored()).toMatchObject({ ...TOKENS, model: 'opus', duration_ms: 700, parent_tool_use_id: 'agent-1' });
      });

      it('진행 중 행은 그대로 둔다 — 실패한 호출일 수 있다', () => {
        saveRequest(db.instance, { ...post('first'), event_type: 'pre_tool' });
        fromTranscript();
        expect(stored()).toMatchObject({ event_type: 'pre_tool', tokens_total: 0 });
      });

      it('기록이 먼저 저장됐으면 늦게 온 훅의 결과와 걸린 시간을 더한다', () => {
        fromTranscript();
        const later = post('late', { duration_ms: 700, agent_id: 'a1' });
        expect(saveRequest(db.instance, later)).toMatchObject({ duplicate: true, filled: true });
        const [{ id }] = fetchAllRows(db.instance, sessionId);
        expect(getRequestById(db.instance, id)).toMatchObject({ ...TOKENS, duration_ms: 700, agent_id: 'a1', payload: later.payload });
      });
    });
  });

  it('다른 session_id 의 같은 tool_use_id — 머지 격리 (session 별 SSoT)', () => {
    const tuid = 'tu-race-cross-session';
    const otherSessionId = crypto.randomUUID();
    createSession(db.instance, {
      id: otherSessionId,
      project_name: 'race-test',
      started_at: now - 30_000,
    });

    const preA = makePayload({
      id: 'pre-A', session_id: sessionId, event_type: 'pre_tool',
      tool_use_id: tuid, timestamp: now,
    });
    const postB = makePayload({
      id: 'post-B', session_id: otherSessionId, event_type: 'tool',
      tool_use_id: tuid, timestamp: now + 1000, tokens_total: 100,
    });

    saveRequest(db.instance, preA);
    const r = saveRequest(db.instance, postB);
    // post 가 다른 세션 → A 세션의 pre 와 매칭 안 됨 → 일반 INSERT.
    expect(r.wasUpsert).toBe(false);

    const rowsA = fetchAllRows(db.instance, sessionId);
    const rowsB = fetchAllRows(db.instance, otherSessionId);
    expect(rowsA.length).toBe(1);
    expect(rowsA[0].event_type).toBe('pre_tool');
    expect(rowsB.length).toBe(1);
    expect(rowsB[0].event_type).toBe('tool');
  });
});
