/**
 * 턴 컨텍스트 값(prompt.context_tokens) — 세션 컨텍스트 차트 (ux-clarity D-7).
 *
 * 예전 버그: 턴의 컨텍스트 값을 prompt 행 usage(입력 + 캐시)로 냈다. prompt 행 usage 는 UserPromptSubmit 시점
 *   transcript 의 마지막 assistant 값 = 직전 턴 마지막 호출이라, 차트가 한 턴씩 밀리고(첫 턴은 근거 없는 값),
 *   마지막 점이 도넛(현재 컨텍스트 — 최신 대화 본체 프록시 호출)과 어긋났다.
 * 고친 정의: 그 턴의 마지막 대화 본체 프록시 호출(도넛과 같은 조건 — 서브에이전트·부가 질의·압축 요약 제외)의
 *   입력 + 캐시 쓰기 + 캐시 읽기. 프록시가 없으면 그 턴의 마지막 메인 도구·응답 행(서브에이전트 자식 제외). 둘 다
 *   없으면 0(진행 중 첫 호출 전).
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { createProxyRequest, getLatestContextProxyForSession } from '../queries/proxy';
import { getTurnsBySession } from '../queries/request/turn';

let db: Database;
let seq = 0;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
  createSession(db, { id: 's', project_name: 'hub', started_at: 1 });
});
afterEach(() => db.close());

function row(turn: string, type: 'prompt' | 'tool_call' | 'response', ts: number,
  u: { i: number; cr: number; cc: number }, extra: Record<string, unknown> = {}): void {
  createRequest(db, {
    id: `r-${++seq}`, session_id: 's', timestamp: ts, type: type as never, turn_id: turn,
    event_type: type === 'prompt' ? 'prompt' : type === 'tool_call' ? 'tool' : 'assistant_response',
    tool_name: type === 'tool_call' ? 'Bash' : undefined,
    tokens_input: u.i, tokens_output: 10, tokens_total: u.i + 10,
    cache_read_tokens: u.cr, cache_creation_tokens: u.cc, duration_ms: 0, ...extra,
  } as never);
}
function proxy(turn: string, ts: number, u: { i: number; cr: number; cc: number }, extra: Record<string, unknown> = {}): void {
  createProxyRequest(db, {
    id: `p-${++seq}`, timestamp: ts, method: 'POST', path: '/v1/messages', status_code: 200, model: 'claude-opus-5-5',
    tokens_input: u.i, tokens_output: 10, cache_read_tokens: u.cr, cache_creation_tokens: u.cc,
    session_id: 's', turn_id: turn, tools_count: 20, messages_count: 5, api_request_id: `msg_${seq}`, ...extra,
  } as never);
}
/** 턴 번호(turn_index) 순 — getTurnsBySession 은 최신 턴부터 돌려준다. */
const ctx = (turns: ReturnType<typeof getTurnsBySession>) =>
  [...turns].sort((a, b) => a.turn_index - b.turn_index).map((t) => t.prompt?.context_tokens ?? null);

describe('턴 컨텍스트 값 — 그 턴의 마지막 대화 본체 호출', () => {
  it('프록시: 턴마다 마지막 본체 호출, prompt 행(직전 턴 값)은 쓰지 않는다', () => {
    row('t1', 'prompt', 1000, { i: 1184, cr: 0, cc: 0 });        // 근거 없는 첫 prompt 값
    proxy('t1', 1100, { i: 5, cr: 30_000, cc: 20_000 });
    proxy('t1', 1200, { i: 5, cr: 50_000, cc: 1_000 });          // t1 마지막 = 51,005
    row('t2', 'prompt', 2000, { i: 5, cr: 50_000, cc: 1_000 });  // = 직전 턴 값
    proxy('t2', 2100, { i: 5, cr: 51_000, cc: 9_000 });          // t2 마지막 = 60,005
    expect(ctx(getTurnsBySession(db, 's'))).toEqual([51_005, 60_005]);
  });

  it('서브에이전트·부가 질의·압축 요약 요청은 고르지 않는다 — 도넛과 같은 조건', () => {
    row('t1', 'prompt', 1000, { i: 0, cr: 0, cc: 0 });
    proxy('t1', 1100, { i: 5, cr: 40_000, cc: 0 });
    proxy('t1', 1200, { i: 9, cr: 3_000, cc: 0 }, { system_preview: 'x-anthropic-billing-header: cc_is_subagent=true;' });
    proxy('t1', 1300, { i: 9, cr: 100, cc: 0 }, { tools_count: 0 });
    proxy('t1', 1400, { i: 9, cr: 90_000, cc: 0 }, { request_preview: 'CRITICAL: Respond with TEXT ONLY. Do NOT call any tools.' });
    expect(ctx(getTurnsBySession(db, 's'))).toEqual([40_005]);
  });

  it('마지막 턴 값 = 도넛의 현재 컨텍스트(getLatestContextProxyForSession)', () => {
    row('t1', 'prompt', 1000, { i: 0, cr: 0, cc: 0 });
    proxy('t1', 1100, { i: 5, cr: 40_000, cc: 0 });
    row('t2', 'prompt', 2000, { i: 5, cr: 40_000, cc: 0 });
    proxy('t2', 2100, { i: 7, cr: 70_000, cc: 300 });
    const latest = getLatestContextProxyForSession(db, 's')!;
    const donut = latest.tokens_input + latest.cache_read_tokens + latest.cache_creation_tokens;
    expect(ctx(getTurnsBySession(db, 's')).at(-1)).toBe(donut); // 가장 최근 턴
  });

  it('프록시 없는 세션: 그 턴의 마지막 메인 도구·응답 행, 서브에이전트 자식 행은 제외', () => {
    row('t1', 'prompt', 1000, { i: 1184, cr: 0, cc: 0 });
    row('t1', 'tool_call', 1100, { i: 3, cr: 20_000, cc: 5_000 });
    row('t1', 'tool_call', 1200, { i: 1, cr: 2_000, cc: 0 }, { parent_tool_use_id: 'toolu_agent' }); // 서브에이전트 자식
    row('t1', 'response', 1300, { i: 3, cr: 25_000, cc: 100 });   // 마지막 메인 = 25,103
    expect(ctx(getTurnsBySession(db, 's'))).toEqual([25_103]);
  });

  it('아직 호출이 없는 턴은 0', () => {
    row('t1', 'prompt', 1000, { i: 1184, cr: 0, cc: 0 });
    expect(ctx(getTurnsBySession(db, 's'))).toEqual([0]);
  });
});
