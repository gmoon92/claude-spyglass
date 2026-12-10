/**
 * 문서 건강(4.17 HR1·HR7) 저장소 집계 — 문서별 불린 턴·중단 수, 365일 마지막 호출.
 *
 * 왜:
 *  - 카탈로그의 "호출" 은 호출 수라, 한 턴에 같은 스킬을 세 번 부르면 3 이다. 문서 건강은 "몇 번의 일에서 불렸나" 가
 *    필요하다 → 서로 다른 (세션, 턴) 수. 한 턴 안의 서브에이전트 행도 부모 턴에 묶여 있어 같은 턴으로 센다.
 *  - 오발 신호인 사용자 중단(tool_interrupted)은 카탈로그에 없다.
 *  - 정리 후보 "90일 동안 안 불림" 은 원본(30일)으로는 알 수 없다 → 365일 요약(stats_meta_usage_hourly)의 마지막 호출.
 * 대기 중 행(pre_tool, 아직 끝나지 않은 호출)은 카탈로그와 같은 규칙으로 세지 않는다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { getMetaDocLastCalls, getMetaDocTurnStats } from '../queries/docs-health';

let db: Database;
let seq = 0;
const NOW = Date.UTC(2026, 11, 20, 12);
const DAY = 86_400_000;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
  createSession(db, { id: 's1', project_name: 'hub', started_at: 1 });
  createSession(db, { id: 's2', project_name: 'toy', started_at: 1 });
});
afterEach(() => db.close());

function call(opts: {
  session?: string; turn: string; tool?: 'Skill' | 'Agent'; name: string; ts?: number;
  event?: 'tool' | 'pre_tool'; interrupted?: boolean;
}): void {
  seq += 1;
  createRequest(db, {
    id: `r${seq}`, session_id: opts.session ?? 's1', turn_id: opts.turn, timestamp: opts.ts ?? NOW - 60_000,
    type: 'tool_call', tool_name: opts.tool ?? 'Skill', tool_detail: opts.name, tool_use_id: `tu${seq}`,
    event_type: opts.event ?? 'tool', tool_interrupted: opts.interrupted ? 1 : null,
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 1,
  } as never);
}

describe('getMetaDocTurnStats', () => {
  it('같은 턴에서 여러 번 불러도 턴은 하나, 세션이 달라도 턴 id 가 같으면 따로 센다', () => {
    call({ turn: 's1-T1', name: 'commit' });
    call({ turn: 's1-T1', name: 'commit' });
    call({ turn: 's1-T2', name: 'commit' });
    call({ session: 's2', turn: 's1-T1', name: 'commit' });
    const m = getMetaDocTurnStats(db, { fromTs: NOW - DAY, toTs: NOW });
    expect(m.get('skill\u0000commit')).toEqual({ turns: 3, interrupts: 0 });
  });

  it('에이전트는 agent 로, 중단은 따로 센다', () => {
    call({ turn: 's1-T1', tool: 'Agent', name: 'Explore' });
    call({ turn: 's1-T2', tool: 'Agent', name: 'Explore', interrupted: true });
    expect(getMetaDocTurnStats(db, { fromTs: NOW - DAY, toTs: NOW }).get('agent\u0000Explore'))
      .toEqual({ turns: 2, interrupts: 1 });
  });

  it('대기 중(pre_tool) 행과 기간 밖 행은 세지 않는다', () => {
    call({ turn: 's1-T1', name: 'push', event: 'pre_tool' });
    call({ turn: 's1-T2', name: 'push', ts: NOW - 3 * DAY });
    expect(getMetaDocTurnStats(db, { fromTs: NOW - DAY, toTs: NOW }).has('skill\u0000push')).toBe(false);
  });

  it('프로젝트로 좁히면 그 프로젝트 세션의 호출만', () => {
    call({ turn: 'a', name: 'commit' });
    call({ session: 's2', turn: 'b', name: 'commit' });
    expect(getMetaDocTurnStats(db, { fromTs: NOW - DAY, toTs: NOW, project: 'toy' }).get('skill\u0000commit'))
      .toEqual({ turns: 1, interrupts: 0 });
  });
});

describe('getMetaDocLastCalls', () => {
  it('365일 요약에서 문서별 마지막 호출 시각(ms, 시 단위)과 호출 수 — 원본이 지워져도 남는다', () => {
    call({ turn: 't1', name: 'commit', ts: NOW - 100 * DAY });
    call({ turn: 't2', name: 'commit', ts: NOW - 10 * DAY });
    db.run('DELETE FROM requests'); // 원본 정리 뒤에도 요약은 남는다
    const m = getMetaDocLastCalls(db);
    const hour = Math.floor((NOW - 10 * DAY) / 3_600_000) * 3_600_000;
    expect(m.get('skill\u0000commit')).toEqual({ last_called_at: hour, calls: 2 });
  });
});
