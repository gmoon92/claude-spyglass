/**
 * friction — 마찰 신호 집계(queries/friction.ts) 단위 테스트.
 *
 * 검증 핵심:
 *  - 이벤트 종류별 카운트(도구 실패·중단·권한 요청/거부·API 실패·압축)와 세션·도구별 분해
 *  - 오류문은 첫 줄 200자만 노출
 *  - 연속 실패(repeated_failures): 같은 도구가 끊김 없이 이어지고 간격이 10분 이내일 때만 묶임. 그 사이에 끝난 성공이 있으면 끊김
 *  - SQL 단계 필터(타입·기간·세션·cwd 접두)와 limit 상한(CwdChanged 같은 잡음에 밀리지 않음)
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createEvent, type ClaudeEvent } from '../queries/event';
import { createRequest } from '../queries/request/write';
import {
  getFrictionSummary,
  summarizeFriction,
  REPEAT_GAP_MS,
  FRICTION_ERROR_MAX_CHARS,
} from '../queries/friction';

let db: Database;
let seq = 0;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
});
afterEach(() => db.close());

function ev(
  type: string,
  session: string,
  ts: number,
  payload: Record<string, unknown> = {},
  cwd = '/work/hub',
): ClaudeEvent {
  return {
    event_id: `e-${++seq}`,
    event_type: type,
    session_id: session,
    cwd,
    timestamp: ts,
    payload: JSON.stringify(payload),
  };
}
function insert(...events: ClaudeEvent[]): void {
  for (const e of events) createEvent(db, e);
}
const fail = (s: string, ts: number, tool: string, extra: Record<string, unknown> = {}) =>
  ev('PostToolUseFailure', s, ts, { tool_name: tool, error: 'Exit code 1\nstack...', is_interrupt: false, ...extra });

describe('summarizeFriction — 집계', () => {
  it('종류별 totals 와 세션별 분해', () => {
    const r = summarizeFriction([
      fail('a', 1, 'Bash'),
      fail('a', 2, 'Edit', { is_interrupt: true }),
      ev('PermissionRequest', 'a', 3),
      ev('PermissionDenied', 'b', 4),
      ev('StopFailure', 'b', 5),
      ev('PreCompact', 'b', 6),
    ]);
    expect(r.totals).toEqual({
      tool_failures: 2, interrupts: 1, permission_requests: 1,
      permission_denied: 1, stop_failures: 1, compactions: 1,
    });
    const a = r.by_session.find((s) => s.session_id === 'a')!;
    expect(a.tool_failures).toBe(2);
    expect(a.interrupts).toBe(1);
    expect(a.permission_requests).toBe(1);
    expect(a.last_event_at).toBe(3);
    const b = r.by_session.find((s) => s.session_id === 'b')!;
    expect(b.permission_denied).toBe(1);
    expect(b.compactions).toBe(1);
  });

  it('세션은 마찰 합계 큰 순(압축은 합계에서 제외)', () => {
    const r = summarizeFriction([
      ev('PreCompact', 'only-compact', 1), ev('PreCompact', 'only-compact', 2),
      fail('one-fail', 3, 'Bash'),
    ]);
    expect(r.by_session.map((s) => s.session_id)).toEqual(['one-fail', 'only-compact']);
  });

  it('top_failing_tools — 실패 많은 순, 마지막 오류는 첫 줄만', () => {
    const r = summarizeFriction([
      fail('a', 1, 'Bash', { error: 'first failure' }),
      fail('a', 2, 'Bash', { error: 'Exit code 2\nsecret=abc\nmore' }),
      fail('a', 3, 'Read', { error: 'ENOENT' }),
    ]);
    expect(r.top_failing_tools.map((t) => t.tool_name)).toEqual(['Bash', 'Read']);
    expect(r.top_failing_tools[0].failures).toBe(2);
    expect(r.top_failing_tools[0].last_error).toBe('Exit code 2'); // 둘째 줄(secret=...) 미노출
    expect(r.top_failing_tools[0].last_at).toBe(2);
  });

  it('오류문은 FRICTION_ERROR_MAX_CHARS 자로 자른다', () => {
    const r = summarizeFriction([fail('a', 1, 'Bash', { error: 'x'.repeat(1000) })]);
    expect(r.top_failing_tools[0].last_error).toHaveLength(FRICTION_ERROR_MAX_CHARS);
  });

  it('도구명이 없거나 payload 가 깨져도 unknown 으로 센다', () => {
    const broken: ClaudeEvent = { ...ev('PostToolUseFailure', 'a', 1), payload: '{not json' };
    const r = summarizeFriction([broken, ev('PostToolUseFailure', 'a', 2, {})]);
    expect(r.top_failing_tools).toHaveLength(1);
    expect(r.top_failing_tools[0]).toMatchObject({ tool_name: 'unknown', failures: 2, last_error: null });
  });

  it('입력 순서와 무관하게 시간순으로 처리한다', () => {
    const r = summarizeFriction([fail('a', 3, 'Bash'), fail('a', 1, 'Bash'), fail('a', 2, 'Bash')]);
    expect(r.repeated_failures).toEqual([{ session_id: 'a', tool_name: 'Bash', streak: 3, first_at: 1, last_at: 3 }]);
  });
});

describe('summarizeFriction — 연속 실패', () => {
  it('같은 도구 3회 연속 → streak 3', () => {
    const r = summarizeFriction([fail('a', 1, 'Bash'), fail('a', 2, 'Bash'), fail('a', 3, 'Bash')]);
    expect(r.repeated_failures).toHaveLength(1);
    expect(r.repeated_failures[0].streak).toBe(3);
  });

  it('다른 도구 실패가 끼면 끊긴다', () => {
    const r = summarizeFriction([fail('a', 1, 'Bash'), fail('a', 2, 'Bash'), fail('a', 3, 'Read'), fail('a', 4, 'Bash')]);
    expect(r.repeated_failures).toEqual([]); // Bash 2 + Read 1 + Bash 1
  });

  it('간격이 REPEAT_GAP_MS 를 넘으면 끊긴다', () => {
    const r = summarizeFriction([
      fail('a', 0, 'Bash'), fail('a', 1000, 'Bash'),
      fail('a', 1000 + REPEAT_GAP_MS + 1, 'Bash'),
    ]);
    expect(r.repeated_failures).toEqual([]);
  });

  it('세션이 다르면 섞이지 않는다', () => {
    const r = summarizeFriction([fail('a', 1, 'Bash'), fail('b', 2, 'Bash'), fail('a', 3, 'Bash'), fail('b', 4, 'Bash')]);
    expect(r.repeated_failures).toEqual([]);
  });

  it('repeatMin 으로 기준을 바꾼다(최소 2)', () => {
    const events = [fail('a', 1, 'Bash'), fail('a', 2, 'Bash')];
    expect(summarizeFriction(events).repeated_failures).toEqual([]);
    expect(summarizeFriction(events, { repeatMin: 2 }).repeated_failures).toHaveLength(1);
    expect(summarizeFriction([fail('a', 1, 'Bash')], { repeatMin: 0 }).repeated_failures).toEqual([]);
  });
});

describe('getFrictionSummary — DB 조회', () => {
  it('마찰 타입만 읽는다 (CwdChanged 등 잡음 제외)', () => {
    insert(ev('CwdChanged', 'a', 1), ev('ConfigChange', 'a', 2), fail('a', 3, 'Bash'));
    const r = getFrictionSummary(db, {});
    expect(r.scanned_events).toBe(1);
    expect(r.totals.tool_failures).toBe(1);
  });

  it('잡음이 많아도 limit 에 밀리지 않는다', () => {
    for (let i = 0; i < 50; i++) insert(ev('CwdChanged', 'a', 100 + i));
    insert(fail('a', 1, 'Bash'));
    const r = getFrictionSummary(db, { limit: 5 });
    expect(r.totals.tool_failures).toBe(1);
    expect(r.truncated).toBe(false);
  });

  it('limit 에 걸리면 최신 이벤트를 남기고 truncated=true', () => {
    insert(fail('a', 1, 'Old'), fail('a', 2, 'Mid'), fail('a', 3, 'New'));
    const r = getFrictionSummary(db, { limit: 2 });
    expect(r.truncated).toBe(true);
    expect(r.top_failing_tools.map((t) => t.tool_name).sort()).toEqual(['Mid', 'New']);
  });

  it('기간 필터 — from·to 모두 포함', () => {
    insert(fail('a', 10, 'T10'), fail('a', 20, 'T20'), fail('a', 30, 'T30'));
    const r = getFrictionSummary(db, { fromTs: 20, toTs: 30 });
    expect(r.top_failing_tools.map((t) => t.tool_name).sort()).toEqual(['T20', 'T30']);
  });

  it('session_id 필터', () => {
    insert(fail('a', 1, 'Bash'), fail('b', 2, 'Bash'));
    const r = getFrictionSummary(db, { sessionId: 'b' });
    expect(r.by_session.map((s) => s.session_id)).toEqual(['b']);
  });

  it('cwd_prefix 필터 — 접두 일치만, % 와 _ 는 와일드카드가 아니다', () => {
    insert(
      fail('hub', 1, 'Bash'),
      { ...fail('sub', 2, 'Bash'), cwd: '/work/hub/workspace/x' },
      { ...fail('other', 3, 'Bash'), cwd: '/work/other' },
      { ...fail('pct', 4, 'Bash'), cwd: '/work/100%/y' },
    );
    expect(getFrictionSummary(db, { cwdPrefix: '/work/hub' }).by_session.map((s) => s.session_id).sort())
      .toEqual(['hub', 'sub']);
    expect(getFrictionSummary(db, { cwdPrefix: '/work/%' }).by_session).toEqual([]); // 리터럴 '%' 로만 비교
    expect(getFrictionSummary(db, { cwdPrefix: '/work/100%' }).by_session.map((s) => s.session_id)).toEqual(['pct']);
  });

  it('결과가 없으면 0 / 빈 배열', () => {
    const r = getFrictionSummary(db, {});
    expect(r.totals.tool_failures).toBe(0);
    expect(r.by_session).toEqual([]);
    expect(r.top_failing_tools).toEqual([]);
    expect(r.repeated_failures).toEqual([]);
    expect(r.scanned_events).toBe(0);
    expect(r.truncated).toBe(false);
  });
});

describe('getFrictionSummary — 실패 사이에 끝난 성공', () => {
  /** 끝난 호출. 저장되는 시각은 시작이라 끝은 걸린 시간을 더한 때다. */
  const call = (session: string, startedAt: number, tool: string, extra: Partial<Parameters<typeof createRequest>[1]> = {}) =>
    createRequest(db, {
      id: `pre-${++seq}`, session_id: session, timestamp: startedAt, type: 'tool_call', tool_name: tool,
      tool_use_id: `tu-${seq}`, event_type: 'tool', duration_ms: 10, ...extra,
    });
  const streaks = () => getFrictionSummary(db, {}).repeated_failures.map((r) => [r.streak, r.first_at, r.last_at]);
  const byAgent = (agent: string, e: ClaudeEvent): ClaudeEvent => ({ ...e, agent_id: agent });

  it('같은 도구가 사이에 성공하면 연속이 아니다', () => {
    insert(fail('a', 1000, 'Bash'), fail('a', 2000, 'Bash'), fail('a', 3000, 'Bash'));
    call('a', 2500, 'Bash');
    expect(streaks()).toEqual([]);
  });

  it('성공 뒤에 다시 이어진 실패는 그때부터 센다', () => {
    insert(...[1000, 2000, 3000, 4000, 5000].map((t) => fail('a', t, 'Bash')));
    call('a', 2500, 'Bash');
    expect(streaks()).toEqual([[3, 3000, 5000]]);
  });

  it('다른 도구나 다른 세션의 성공, 아직 끝나지 않은 호출은 끊지 않는다', () => {
    insert(fail('a', 1000, 'Bash'), fail('a', 2000, 'Bash'), fail('a', 3000, 'Bash'));
    call('a', 1500, 'Read');
    call('b', 1500, 'Bash');
    call('a', 1500, 'Bash', { event_type: 'pre_tool', duration_ms: 0 });
    expect(streaks()).toEqual([[3, 1000, 3000]]);
  });

  it('오래 걸린 성공은 시작이 아니라 끝난 때로 본다', () => {
    insert(fail('a', 1000, 'Bash'), fail('a', 2000, 'Bash'), fail('a', 3000, 'Bash'));
    call('a', 1500, 'Bash', { duration_ms: 60_000 }); // 사이에 시작해 마지막 실패 뒤에 끝남
    expect(streaks()).toEqual([[3, 1000, 3000]]);
    call('a', 100, 'Bash', { duration_ms: 2400 }); // 첫 실패 전에 시작해 사이에 끝남
    expect(streaks()).toEqual([]);
  });

  it('나란히 부른 호출은 끝난 차례로 본다', () => {
    insert(fail('a', 1000, 'Bash'), fail('a', 1100, 'Bash'), fail('a', 1200, 'Bash'));
    call('a', 990, 'Bash', { duration_ms: 500 }); // 함께 시작했지만 셋이 모두 실패한 뒤에 끝남
    expect(streaks()).toEqual([[3, 1000, 1200]]);
  });

  it('시작 기록을 놓친 호출은 저장된 시각이 이미 끝이다', () => {
    insert(fail('a', 1000, 'Bash'), fail('a', 2000, 'Bash'), fail('a', 3000, 'Bash'));
    call('a', 2500, 'Bash', { id: 'tool-1', duration_ms: 60_000 });
    expect(streaks()).toEqual([]);
  });

  it('에이전트마다 따로 센다 — 남의 성공은 끊지 않고 남의 실패는 잇지 않는다', () => {
    insert(
      fail('a', 1000, 'Bash'), fail('a', 2000, 'Bash'), fail('a', 3000, 'Bash'),
      byAgent('w1', fail('a', 1500, 'Read')), byAgent('w1', fail('a', 2500, 'Read')), byAgent('w2', fail('a', 2600, 'Read')),
    );
    call('a', 2200, 'Bash', { agent_id: 'w1' });
    call('a', 2300, 'Bash', { id: 'sub-1', source: 'subagent-transcript', duration_ms: 0 }); // 누구인지 남지 않는 하위 에이전트 기록
    expect(streaks()).toEqual([[3, 1000, 3000]]);
  });

  it('하위 에이전트 기록에서 옮긴 성공도 누구인지 알면 그 에이전트의 실패를 끊는다', () => {
    insert(...[1000, 2000, 3000].map((t) => byAgent('w1', fail('a', t, 'Bash'))));
    call('a', 1900, 'Bash', { id: 'sub-1', source: 'subagent-transcript', agent_id: 'w1', duration_ms: 5000 }); // 마지막 실패 뒤에 끝남
    expect(streaks()).toEqual([[3, 1000, 3000]]);
    call('a', 1900, 'Bash', { id: 'sub-2', source: 'subagent-transcript', agent_id: 'w1', duration_ms: 500 });
    expect(streaks()).toEqual([]);
  });

  it('이어진 실패가 없으면 성공을 찾지 않는다 — 대부분의 조회가 요청 표를 읽지 않는다', () => {
    const spans: unknown[] = [];
    const look = (...events: ClaudeEvent[]) => { summarizeFriction(events, { successEndsIn: (span) => { spans.push(span); return []; } }); return spans.length; };
    expect(look(fail('a', 1000, 'Bash'), fail('a', 2000, 'Bash'), fail('a', 3000, 'Read'), fail('b', 4000, 'Bash'))).toBe(0);
    expect(look(...[1000, 2000, 3000].map((t) => fail('a', t, 'Bash')))).toBe(1);
  });

  it('끊긴 묶음의 까닭은 남은 실패에서만 고른다', () => {
    const glob = { error: 'Exit code 1\n(eval):1: no matches found: *.x' };
    insert(fail('a', 1000, 'Bash', glob), fail('a', 2000, 'Bash', glob), ...[3000, 4000, 5000].map((t) => fail('a', t, 'Bash')));
    call('a', 2500, 'Bash');
    expect(getFrictionSummary(db, { causes: true }).repeated_failures).toMatchObject([{ streak: 3, cause: null }]);
  });
});

describe('말없이 끝난 명령', () => {
  const quiet = (at: number, error = 'Exit code 1') => fail('a', at, 'Bash', { error });
  const runs = (events: ClaudeEvent[]) => summarizeFriction(events).repeated_failures.map((r) => r.streak);

  it('출력 없이 Exit code 1 로만 끝난 묶음은 막힌 것이 아니다 — 실패 수에는 센다', () => {
    const r = summarizeFriction([quiet(1), quiet(2, 'Exit code 1\n'), quiet(3)]);
    expect(r.repeated_failures).toEqual([]);
    expect(r.totals.tool_failures).toBe(3);
  });

  it('하나라도 글이 있거나 다른 번호면 그대로 둔다', () => {
    expect(runs([quiet(1), quiet(2, 'Exit code 1\nerror: bad'), quiet(3)])).toEqual([3]);
    expect(runs([quiet(1), quiet(2, 'Exit code 124'), quiet(3)])).toEqual([3]);
    expect(runs([1, 2, 3].map((t) => fail('a', t, 'Bash', { error: undefined })))).toEqual([3]);
  });
});
