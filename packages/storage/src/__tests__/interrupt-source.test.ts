/**
 * 문서 중단 출처(5.1 K12) — 대화 본문의 중단 결과를 tool_use_id 로 Skill·Agent 호출 행에 잇는다.
 *
 * 왜:
 *  - 사용자가 Skill·Agent 를 멈추면 PostToolUse 가 오지 않는다. 행은 대기 중(pre_tool)으로 남고 tool_interrupted 는
 *    늘 비어 있어 문서 건강 '중단' 이 늘 0 이었다(DH-3).
 *  - 다음 API 요청 본문의 사용자 메시지에 그 tool_use_id 의 오류 결과와 중단 표식이 함께 온다 — 프록시가 그것을 읽어
 *    여기로 넘긴다. 다른 도구(Bash 등)는 마찰 신호가 따로 세므로 건드리지 않는다.
 *  - 출처가 생긴 시각을 남겨 그 전 기간은 0 이 아니라 '셀 수 없음' 으로 가른다(가짜 0 금지).
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { getMetaDocTurnStats } from '../queries/docs-health';
import {
  ensureInterruptSourceSince,
  getInterruptSourceSince,
  markToolUsesInterrupted,
} from '../queries/interrupt-source';

let db: Database;
const NOW = Date.UTC(2026, 11, 20, 12);
const DAY = 86_400_000;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 's1', project_name: 'hub', started_at: 1 });
  createSession(db, { id: 's2', project_name: 'hub', started_at: 1 });
});
afterEach(() => db.close());

function row(id: string, opts: { session?: string; tool: string; detail?: string; useId: string; event?: 'tool' | 'pre_tool' }): void {
  createRequest(db, {
    id, session_id: opts.session ?? 's1', turn_id: 's1-T1', timestamp: NOW - 60_000,
    type: 'tool_call', tool_name: opts.tool, tool_detail: opts.detail ?? null, tool_use_id: opts.useId,
    event_type: opts.event ?? 'pre_tool', tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 1,
  } as never);
}

const interrupted = (id: string): number | null =>
  (db.query('SELECT tool_interrupted AS v FROM requests WHERE id = ?').get(id) as { v: number | null }).v;

describe('markToolUsesInterrupted', () => {
  it('같은 세션의 Skill·Agent 행만 중단으로 표시하고 표시한 행 수를 돌려준다', () => {
    row('a', { tool: 'Agent', detail: 'Explore', useId: 'tu-a' });
    row('b', { tool: 'Skill', detail: 'commit', useId: 'tu-b', event: 'tool' });
    row('c', { tool: 'Bash', useId: 'tu-c' });
    row('d', { session: 's2', tool: 'Agent', detail: 'Explore', useId: 'tu-d' });
    expect(markToolUsesInterrupted(db, 's1', ['tu-a', 'tu-b', 'tu-c', 'tu-d'])).toBe(2);
    expect([interrupted('a'), interrupted('b'), interrupted('c'), interrupted('d')]).toEqual([1, 1, null, null]);
  });

  it('세션이 없거나 id 가 비면 아무것도 하지 않는다', () => {
    row('a', { tool: 'Agent', detail: 'Explore', useId: 'tu-a' });
    expect(markToolUsesInterrupted(db, null, ['tu-a'])).toBe(0);
    expect(markToolUsesInterrupted(db, 's1', [])).toBe(0);
    expect(interrupted('a')).toBeNull();
  });

  it('멈춘 에이전트는 대기 중(pre_tool) 행으로 남아도 문서 건강 중단으로 센다 — 불린 턴에는 넣지 않는다', () => {
    row('a', { tool: 'Agent', detail: 'Explore', useId: 'tu-a' });
    markToolUsesInterrupted(db, 's1', ['tu-a']);
    expect(getMetaDocTurnStats(db, { fromTs: NOW - DAY, toTs: NOW }).get('agent\u0000Explore'))
      .toEqual({ turns: 0, interrupts: 1 });
  });
});

describe('중단 출처 시작 시각', () => {
  it('처음 한 번만 남기고 이후 호출은 처음 값을 그대로 돌려준다', () => {
    expect(getInterruptSourceSince(db)).toBeNull();
    expect(ensureInterruptSourceSince(db, NOW)).toBe(NOW);
    expect(ensureInterruptSourceSince(db, NOW + DAY)).toBe(NOW);
    expect(getInterruptSourceSince(db)).toBe(NOW);
  });
});
