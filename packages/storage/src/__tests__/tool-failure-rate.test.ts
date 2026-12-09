/**
 * 도구 오류율·오류 수 — 실제 실패(PostToolUseFailure) 기준 회귀 테스트 (ux-clarity A3).
 *
 * 재현한 버그:
 *  - 예전 판정은 tool_detail(도구 *입력* 요약: 명령·경로)에 'error' 글자가 있으면 오류로 셌다.
 *    `grep error` 같은 정상 명령이 오류가 되고, 실제 실패는 완료 행이 없어 0 으로 셌다.
 *
 * 검증 핵심:
 *  - 오류율 = 실패 ÷ (완료 + 실패). 사용자 중단(is_interrupt)은 실패에서 뺀다.
 *  - 도구별 error_count(전체·세션·프로젝트)는 같은 실패 이벤트를 센다. Agent/Skill 은 세분화 라벨로 묶는다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createEvent } from '../queries/event';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { getStripStats } from '../queries/request/aggregate-strip';
import { getProjectToolStats, getSessionToolStats, getToolStats } from '../queries/request/aggregate-tool';

let db: Database;
let seq = 0;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
  createSession(db, { id: 's1', project_name: 'hub', started_at: 1 });
  createSession(db, { id: 's2', project_name: 'other', started_at: 1 });
});
afterEach(() => db.close());

function done(session: string, tool: string, detail: string, ts = 1000): void {
  createRequest(db, {
    id: `r-${++seq}`, session_id: session, timestamp: ts, type: 'tool_call' as never,
    tool_name: tool, event_type: 'tool', tool_detail: detail,
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 10, tokens_confidence: 'high',
  });
}
function failed(session: string, tool: string, input: Record<string, unknown> = {}, interrupt = false, ts = 1000): void {
  createEvent(db, {
    event_id: `e-${++seq}`, event_type: 'PostToolUseFailure', session_id: session, cwd: '/w', timestamp: ts,
    payload: JSON.stringify({ tool_name: tool, tool_input: input, error: 'Exit code 1', is_interrupt: interrupt }),
  });
}

describe('오류율 — 실제 실패 기준', () => {
  it('명령 텍스트에 error 가 있는 정상 완료는 오류가 아니고, PostToolUseFailure 는 오류다', () => {
    done('s1', 'Bash', 'grep -n "error" app.log');
    done('s1', 'Read', 'ErrorBanner.tsx');
    failed('s1', 'Bash');
    // 완료 2 + 실패 1 → 1/3
    expect(getStripStats(db).error_rate).toBeCloseTo(1 / 3, 4);
  });

  it('사용자 중단은 오류에서 뺀다', () => {
    done('s1', 'Bash', 'echo error');
    failed('s1', 'Bash', {}, true);
    expect(getStripStats(db).error_rate).toBe(0);
  });

  it('기간 밖 실패는 세지 않는다', () => {
    done('s1', 'Bash', 'ls', 1000);
    failed('s1', 'Bash', {}, false, 5000);
    expect(getStripStats(db, 0, 2000).error_rate).toBe(0);
  });
});

describe('도구별 error_count — 실제 실패 기준', () => {
  beforeEach(() => {
    done('s1', 'Bash', 'grep error');
    done('s1', 'Bash', 'cat error.log');
    failed('s1', 'Bash');
    failed('s1', 'Bash', {}, true);
    done('s1', 'Agent', 'Explore');
    failed('s1', 'Agent', { subagent_type: 'Explore' });
    done('s2', 'Bash', 'echo hi');
    failed('s2', 'Bash');
    failed('s2', 'Bash');
  });

  it('getToolStats(전체)', () => {
    const bash = getToolStats(db).find((r) => r.tool_name === 'Bash')!;
    expect(bash.error_count).toBe(3);
  });

  it('getSessionToolStats(세션)', () => {
    const bash = getSessionToolStats(db, 's1').find((r) => r.tool_name === 'Bash')!;
    expect(bash.error_count).toBe(1);
  });

  it('getProjectToolStats(프로젝트, Agent 세분화 라벨)', () => {
    const rows = getProjectToolStats(db, 'hub');
    expect(rows.find((r) => r.tool_name === 'Bash')!.error_count).toBe(1);
    expect(rows.find((r) => r.tool_name === 'Agent(Explore)')!.error_count).toBe(1);
    const all = getProjectToolStats(db, null);
    expect(all.find((r) => r.tool_name === 'Bash')!.error_count).toBe(3);
  });
});

describe('실패가 많아도 말없이 자르지 않는다 — dfc2524 상한', () => {
  it('2만 건 + 1 의 실패를 모두 센다(같은 ms 에 몰린 6,000건 포함)', async () => {
    const { getToolFailures, TOOL_FAILURE_SCAN_LIMIT } = await import('../queries/request/tool-failure');
    const N = TOOL_FAILURE_SCAN_LIMIT + 1;
    db.transaction(() => {
      // 앞 6,000건은 같은 ms — 페이지 경계가 같은 시각 한가운데 떨어져도 빠짐·중복이 없어야 한다.
      for (let i = 0; i < N; i++) failed(i % 2 ? 's1' : 's2', i % 3 ? 'Bash' : 'Read', {}, false, i < 6000 ? 5000 : 5000 + i);
    })();
    done('s1', 'Bash', 'ls'); // 도구 표 행이 생기도록 완료 1건
    const all = getToolFailures(db);
    expect(all.length).toBe(N);
    expect(getToolFailures(db, { projectName: 'hub' }).length).toBe(Math.floor(N / 2));
    const bash = getToolStats(db).find((t) => t.tool_name === 'Bash');
    expect(bash?.error_count).toBe(all.filter((f) => f.tool_name === 'Bash').length);
  }, 60_000);
});
