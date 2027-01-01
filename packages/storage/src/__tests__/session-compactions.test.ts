/**
 * session-compactions — 세션 압축 이력(queries/compaction.ts getSessionCompactions) 단위 테스트.
 *
 * 검증 핵심:
 *  - PreCompact → SessionStart(compact) → PostCompact 가 한 번의 압축으로 묶인다(시작·완료 시각, trigger)
 *  - 훅이 일부만 등록돼 PreCompact 없이 SessionStart(compact)/PostCompact 만 와도 압축 1건
 *  - 압축 전 값 = 시작 전 마지막 본체 요청, 압축 후 값 = 완료 뒤 첫 본체 요청(서브에이전트·압축 요약 요청 제외)
 *  - 압축 뒤 본체 요청이 아직 없으면 post_* 는 null(측정 대기)
 *  - startup·resume SessionStart 와 다른 세션의 이벤트는 무관
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createEvent, getEventsByTypesInRange } from '../queries/event';
import { createProxyRequest } from '../queries/proxy';
import { getSessionCompactions } from '../queries/compaction';
import { invalidateModelLimitsCache } from '../domain/model-limits';

let db: Database;
let seq = 0;

// 모델 한도 시드·관측 캐시는 DB 가 아니라 프로세스 단위다. 같은 프로세스에서 앞서 돈 테스트 파일이
//   축소 시드(claude-opus-5 없음)로 캐시를 채워 두면 window_max 가 관측 최대(902000)로 떨어진다.
//   bun 의 파일 실행 순서는 파일 시스템마다 달라(CI 리눅스에서만 실패) 매 테스트 앞뒤로 비운다.
beforeEach(() => {
  invalidateModelLimitsCache();
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
});
afterEach(() => {
  db.close();
  invalidateModelLimitsCache();
});

const MAIN_SYSTEM = 'x-anthropic-billing-header: cc_version=2.1.339.abc; cc_entrypoint=cli; You are Claude Code';
const SUB_SYSTEM = 'x-anthropic-billing-header: cc_version=2.1.339.abc; cc_entrypoint=cli; cc_is_subagent=true; You are a Claude agent';

function event(type: string, session: string, ts: number, payload: Record<string, unknown> = {}, source: string | null = null): void {
  createEvent(db, {
    event_id: `e-${++seq}`,
    event_type: type,
    session_id: session,
    timestamp: ts,
    payload: JSON.stringify(payload),
    source,
  });
}

function proxy(session: string, ts: number, ctx: number, over: Record<string, unknown> = {}): void {
  createProxyRequest(db, {
    id: `p-${++seq}`, timestamp: ts, method: 'POST', path: '/v1/messages',
    model: 'claude-opus-5-5', session_id: session,
    tokens_input: ctx, tools_count: 20, messages_count: 50,
    system_preview: MAIN_SYSTEM,
    ...over,
  });
}

describe('getSessionCompactions', () => {
  it('Pre → SessionStart(compact) → Post 를 한 건으로 묶고 전후 본체 값을 채운다', () => {
    proxy('s', 1_000, 900_000);
    event('PreCompact', 's', 2_000, { trigger: 'auto' });
    proxy('s', 2_500, 902_000, { request_preview: 'CRITICAL: Respond with TEXT ONLY. Do NOT call any tools.' });
    event('SessionStart', 's', 3_000, { source: 'compact' }, 'compact');
    event('PostCompact', 's', 3_001, { trigger: 'auto', compact_summary: '...' });
    proxy('s', 3_100, 30_000, { system_preview: SUB_SYSTEM, tools_count: 5, messages_count: 3 });
    proxy('s', 3_200, 67_000);
    proxy('s', 4_000, 70_000);

    const list = getSessionCompactions(db, 's');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      at: 2_000,
      completed_at: 3_000,
      trigger: 'auto',
      pre_tokens: 900_000,
      pre_at: 1_000,
      post_tokens: 67_000,
      post_at: 3_200,
      window_max: 1_000_000,
    });
  });

  it('여러 번 압축하면 시간순으로 각각 돌려준다', () => {
    proxy('s', 1_000, 800_000);
    event('PreCompact', 's', 2_000, { trigger: 'manual' });
    event('SessionStart', 's', 3_000, {}, 'compact');
    proxy('s', 3_500, 50_000);
    proxy('s', 9_000, 850_000);
    event('PreCompact', 's', 10_000, { trigger: 'auto' });
    event('SessionStart', 's', 11_000, {}, 'compact');
    proxy('s', 11_500, 60_000);

    const list = getSessionCompactions(db, 's');
    expect(list.map((c) => [c.trigger, c.pre_tokens, c.post_tokens])).toEqual([
      ['manual', 800_000, 50_000],
      ['auto', 850_000, 60_000],
    ]);
  });

  it('압축 뒤 본체 요청이 아직 없으면 post_* 는 null', () => {
    proxy('s', 1_000, 900_000);
    event('PreCompact', 's', 2_000, { trigger: 'auto' });
    proxy('s', 2_500, 902_000, { request_preview: 'CRITICAL: Respond with TEXT ONLY.' });

    const [c] = getSessionCompactions(db, 's');
    expect(c.completed_at).toBeNull();
    expect(c.pre_tokens).toBe(900_000);
    expect(c.post_tokens).toBeNull();
    expect(c.post_at).toBeNull();
  });

  it('PreCompact 훅이 없어도 SessionStart(compact)·PostCompact 로 한 건을 만든다', () => {
    proxy('s', 1_000, 700_000);
    event('SessionStart', 's', 3_000, {}, 'compact');
    event('PostCompact', 's', 3_001, { trigger: 'manual' });
    proxy('s', 3_500, 40_000);

    const list = getSessionCompactions(db, 's');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ at: 3_000, completed_at: 3_000, trigger: 'manual', pre_tokens: 700_000, post_tokens: 40_000 });
  });

  it('startup·resume SessionStart 와 다른 세션 이벤트는 무관', () => {
    event('SessionStart', 's', 1_000, {}, 'startup');
    event('SessionStart', 's', 2_000, {}, 'resume');
    event('PreCompact', 'other', 3_000, { trigger: 'auto' });
    expect(getSessionCompactions(db, 's')).toEqual([]);
  });

  it('압축 전 본체 요청이 없으면 pre_* 는 null, window_max 는 압축 후 요청 모델 기준', () => {
    event('PreCompact', 's', 2_000, { trigger: 'auto' });
    event('SessionStart', 's', 3_000, {}, 'compact');
    proxy('s', 3_500, 40_000);
    const [c] = getSessionCompactions(db, 's');
    expect(c.pre_tokens).toBeNull();
    expect(c.post_tokens).toBe(40_000);
    expect(c.window_max).toBe(1_000_000);
  });

  it('시작만 있고 대화가 이어졌으면 압축으로 세지 않는다', () => {
    proxy('s', 1_000, 500_000);
    event('PreCompact', 's', 2_000, { trigger: 'auto' });
    proxy('s', 3_000, 510_000);
    expect(getSessionCompactions(db, 's')).toEqual([]);
  });

  it('전후 값을 이웃한 압축 너머에서 집지 않는다', () => {
    proxy('s', 1_000, 800_000);
    event('PreCompact', 's', 2_000, { trigger: 'auto' });
    event('SessionStart', 's', 3_000, {}, 'compact');
    event('PreCompact', 's', 200_000, { trigger: 'manual' });
    event('SessionStart', 's', 201_000, {}, 'compact');
    proxy('s', 202_000, 40_000);
    expect(getSessionCompactions(db, 's').map((c) => [c.pre_tokens, c.post_tokens])).toEqual([[800_000, null], [null, 40_000]]);
  });

  it('프록시를 거치지 않은 호출은 훅이 남긴 값으로 잰다 — 하위 에이전트의 것은 뺀다', () => {
    db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s', '가나', 1)");
    const hook = (id: string, ts: number, ctx: number, agent: string | null = null) => db.run(
      `INSERT INTO requests (id, session_id, timestamp, type, event_type, model, agent_id, api_request_id, tokens_input, tokens_output)
       VALUES (?, 's', ?, 'tool_call', 'tool', 'claude-opus-5-5', ?, ?, ?, 1)`, [id, ts, agent, `m-${id}`, ctx]);
    hook('a', 1_000, 600_000);
    hook('b', 1_500, 9_000, 'agent-1');
    event('PreCompact', 's', 2_000, { trigger: 'auto' });
    event('SessionStart', 's', 3_000, {}, 'compact');
    hook('c', 3_500, 8_000, 'agent-1');
    hook('d', 4_000, 50_000);
    expect(getSessionCompactions(db, 's')).toMatchObject([{ pre_tokens: 600_000, pre_at: 1_000, post_tokens: 50_000, post_at: 4_000 }]);
  });

  it('드문 종류를 두 색인으로 골라도 답과 순서가 같다 — 같은 시각, 다른 세션, 기간, 상한', () => {
    const kinds = ['PreCompact', 'PostToolBatch', 'SessionStart', 'MessageDisplay', 'PostCompact'];
    for (let i = 0; i < 120; i += 1) {
      event(kinds[(i * 7) % 5], i % 3 === 0 ? 'other' : 's', 1_000 + Math.floor(i / 6), { i }, i % 2 ? 'compact' : 'startup');
    }
    const eventTypes = ['PreCompact', 'SessionStart', 'PostCompact'];
    for (const filter of [{ limit: 2_000 }, { limit: 7 }, { limit: 2_000, fromTs: 1_004, toTs: 1_012 }]) {
      for (const sessionId of ['s', 'other', 'missing']) {
        const plain = getEventsByTypesInRange(db, { eventTypes, sessionId, ...filter });
        expect(getEventsByTypesInRange(db, { eventTypes, sessionId, rareInSession: true, ...filter })).toEqual(plain);
        expect(plain.length > 0).toBe(sessionId !== 'missing');
      }
    }
  });
});
