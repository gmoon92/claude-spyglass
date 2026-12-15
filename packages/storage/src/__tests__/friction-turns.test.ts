/**
 * 연속 실패 묶음의 턴 위치(5.1 C8 도구 탭 '막힌 곳') — locateRepeatTurns
 *
 * 실패 이벤트(claude_events)에는 turn_id 가 없어 시각으로 턴을 찾는다. 턴 번호는 세션 상세(getTurnsBySession)와
 * 같은 정의여야 화면의 "T44부터 T47까지" 와 상세의 턴 번호가 맞는다.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { locateRepeatTurns } from '../queries/friction';
import { getTurnsBySession } from '../queries/request/turn';

let db: Database;
let seq = 0;
function req(session: string, turn: string, ts: number, type: string, extra: { event_type?: string; tool_name?: string } = {}): void {
  db.query(
    `INSERT INTO requests (id, session_id, timestamp, type, turn_id, event_type, tool_name) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(`r-${++seq}`, session, ts, type, turn, extra.event_type ?? null, extra.tool_name ?? null);
}

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run("INSERT INTO sessions (id, project_name, started_at, alias_no) VALUES ('s1', 'hub', 0, 3), ('s2', 'hub', 0, NULL)");
  // pre_tool 행은 조회 가시성 정책(ACTIVE_REQUEST_FILTER_SQL)상 턴을 만들지 않는다 — 50 에 있어도 T1 이 아니다.
  req('s1', 't-pre', 50, 'tool_call', { event_type: 'pre_tool', tool_name: 'Bash' });
  req('s1', 't-a', 100, 'prompt');
  req('s1', 't-b', 200, 'prompt');
  req('s1', 't-b', 250, 'tool_call', { tool_name: 'Bash' });
  req('s1', 't-c', 300, 'prompt');
  req('s2', 't-x', 1000, 'prompt');
});
afterEach(() => db.close());

describe('locateRepeatTurns', () => {
  it('묶음의 첫·마지막 실패 시각이 든 턴 번호와 첫 턴 id, 세션 별칭 번호를 붙인다', () => {
    const [r] = locateRepeatTurns(db, [{ session_id: 's1', tool_name: 'Bash', streak: 4, first_at: 210, last_at: 320 }]);
    expect(r).toMatchObject({ first_turn_id: 't-b', first_turn_index: 2, last_turn_index: 3, alias_no: 3, project_name: 'hub' });
  });

  it('턴 번호가 세션 상세(getTurnsBySession)의 turn_index 와 같다', () => {
    const turns = getTurnsBySession(db, 's1', { includePayload: false });
    const [r] = locateRepeatTurns(db, [{ session_id: 's1', tool_name: 'Bash', streak: 3, first_at: 260, last_at: 260 }]);
    expect(turns.find((t) => t.turn_id === r.first_turn_id)?.turn_index).toBe(r.first_turn_index ?? -1);
  });

  it('첫 턴보다 앞선 실패는 턴을 모른다(null), 별칭이 없으면 null', () => {
    const [a, b] = locateRepeatTurns(db, [
      { session_id: 's1', tool_name: 'Read', streak: 3, first_at: 60, last_at: 110 },
      { session_id: 's2', tool_name: 'Bash', streak: 3, first_at: 1500, last_at: 1600 },
    ]);
    expect(a).toMatchObject({ first_turn_id: null, first_turn_index: null, last_turn_index: 1 });
    expect(b).toMatchObject({ first_turn_id: 't-x', first_turn_index: 1, last_turn_index: 1, alias_no: null });
  });

  it('세션 행이 없으면 프로젝트도 모른다(null)', () => {
    const [r] = locateRepeatTurns(db, [{ session_id: 'ghost', tool_name: 'Bash', streak: 3, first_at: 1, last_at: 2 }]);
    expect(r).toMatchObject({ alias_no: null, project_name: null, first_turn_id: null });
  });

  it('원래 칸은 그대로 둔다', () => {
    const row = { session_id: 's1', tool_name: 'Bash', streak: 4, first_at: 210, last_at: 320 };
    const [r] = locateRepeatTurns(db, [row]);
    expect(r).toMatchObject(row);
  });
});
