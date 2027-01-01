/** 세션 상태 다섯 — 마지막 기록 하나로 정한다(queries/session-state.ts). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { listSessionStates } from '../queries/session-state';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = 100 * MIN;
let db: Database;
let seq = 0;

function event(type: string, at: number, notification: string | null = null, source: string | null = null, agent: string | null = null): void {
  db.query('INSERT INTO claude_events (event_id, event_type, session_id, timestamp, notification_type, source, agent_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(`e-${++seq}`, type, 's1', at, notification, source, agent);
}
const start = (at: number, source = 'resume'): void => event('SessionStart', at, null, source);
function request(type: string, at: number): void {
  db.query('INSERT INTO requests (id, session_id, timestamp, type) VALUES (?, ?, ?, ?)').run(`r-${++seq}`, 's1', at, type);
}
const stateOf = (now = NOW) => listSessionStates(db, { now, activeSince: 0 })[0];

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'hub', 0)");
});
afterEach(() => db.close());

describe('listSessionStates', () => {
  it('입력이나 도구가 마지막이면 도는 중이다', () => {
    event('Stop', NOW - 5 * MIN);
    request('prompt', NOW - 4 * MIN);
    expect(stateOf()).toMatchObject({ state: 'running', startedAt: NOW - 4 * MIN });
  });

  it('허락을 물은 뒤 아무 일도 없으면 기다리는 중이고, 처음 물은 때부터 센다', () => {
    request('tool_call', NOW - 3 * MIN - 90);
    event('PermissionRequest', NOW - 3 * MIN);
    event('Notification', NOW - 3 * MIN + 6_000, 'permission_prompt');
    expect(stateOf()).toMatchObject({ state: 'waiting', startedAt: NOW - 3 * MIN });
  });

  it('답을 마치면 쉬는 중이고, 1분 뒤 오는 알림이 아니라 답을 마친 때부터 센다', () => {
    event('Stop', NOW - 3 * MIN);
    event('Notification', NOW - 2 * MIN, 'idle_prompt');
    expect(stateOf()).toMatchObject({ state: 'resting', startedAt: NOW - 3 * MIN });
  });

  it('앞 입력에서 물은 때까지 거슬러 올라가지 않는다', () => {
    event('Stop', NOW - 20 * MIN);
    request('prompt', NOW - 10 * MIN);
    event('Stop', NOW - 3 * MIN);
    expect(stateOf()).toMatchObject({ state: 'resting', startedAt: NOW - 3 * MIN });
  });

  it('답을 마친 뒤 오는 하위 에이전트의 끝과 일이 아닌 이벤트는 상태를 바꾸지 않는다', () => {
    event('Stop', NOW - 3 * MIN);
    for (const [i, type] of ['SubagentStop', 'MessageDisplay', 'ConfigChange', 'CwdChanged', 'InstructionsLoaded', 'TaskCreated', 'TaskCompleted'].entries()) {
      event(type, NOW - 2 * MIN + i);
    }
    expect(stateOf().state).toBe('resting');
  });

  it('마지막 기록이 30분을 넘으면 소식 끊김이고, 무엇이 마지막이었는지는 남긴다', () => {
    request('tool_call', NOW - 30 * MIN);
    expect(stateOf().state).toBe('running');
    expect(stateOf(NOW + 1)).toMatchObject({ state: 'silent', last: 'running' });
  });

  it('답하지 않은 물음만 하루를 기다린다. 부르는 쪽이 30분만 보아도 같다', () => {
    event('PermissionRequest', NOW);
    for (const activeSince of [0, NOW + DAY - 30 * MIN]) {
      expect(listSessionStates(db, { now: NOW + DAY, activeSince })).toMatchObject([{ state: 'waiting', startedAt: NOW }]);
    }
    expect(stateOf(NOW + DAY + 1)).toMatchObject({ state: 'silent', last: 'waiting', startedAt: NOW });
    expect(listSessionStates(db, { now: NOW + DAY + 1, activeSince: NOW + DAY })).toEqual([]);
  });

  it('하위 에이전트의 물음이 하루를 넘겨도 주 대화가 일하면 도는 중이다', () => {
    event('PermissionRequest', NOW, null, null, 'a1');
    request('tool_call', NOW + DAY + MIN);
    expect(stateOf(NOW + DAY + MIN)).toMatchObject({ state: 'running', asks: [] });
  });

  it('끝난 세션은 마지막 기록과 상관없이 끝남이다', () => {
    event('PermissionRequest', NOW - MIN);
    db.run('UPDATE sessions SET ended_at = ?', [NOW]);
    expect(stateOf().state).toBe('ended');
  });

  describe('묻는 채로 창을 닫고 이어 열기만 하면', () => {
    it('없어진 물음을 기다리지 않는다. 도는 중도 아니다', () => {
      start(NOW - 20 * MIN, 'startup');
      start(NOW - 15 * MIN, 'compact');
      event('PermissionRequest', NOW - 10 * MIN);
      event('SessionEnd', NOW - 5 * MIN);
      start(NOW - 4 * MIN);
      expect(stateOf()).toMatchObject({ state: 'silent', last: 'running', asks: [] });
    });

    it('이어 연 창에서 다시 물으면 기다리는 중이고, 새 말을 치면 도는 중이다', () => {
      start(NOW - 20 * MIN, 'startup');
      event('PermissionRequest', NOW - 10 * MIN);
      event('SessionEnd', NOW - 5 * MIN);
      start(NOW - 4 * MIN);
      request('prompt', NOW - 3 * MIN);
      expect(stateOf()).toMatchObject({ state: 'running', startedAt: NOW - 3 * MIN });
      event('PermissionRequest', NOW - 2 * MIN);
      expect(stateOf()).toMatchObject({ state: 'waiting', startedAt: NOW - 2 * MIN });
    });

    it('다른 창이 열려 있었으면 그 창의 물음일 수 있어 그대로 둔다', () => {
      start(NOW - 20 * MIN, 'startup');
      start(NOW - 15 * MIN);
      event('PermissionRequest', NOW - 10 * MIN);
      event('SessionEnd', NOW - 5 * MIN);
      start(NOW - 4 * MIN);
      expect(stateOf()).toMatchObject({ state: 'waiting', startedAt: NOW - 10 * MIN });
    });

    it('닫은 기록이 없거나 묻기 전에 닫았으면 그대로 둔다', () => {
      start(NOW - 20 * MIN, 'startup');
      event('SessionEnd', NOW - 15 * MIN);
      start(NOW - 14 * MIN);
      event('PermissionRequest', NOW - 10 * MIN);
      start(NOW - 4 * MIN);
      expect(stateOf().state).toBe('waiting');
    });
  });

  it('activeSince 앞에서 멈춘 세션과 기록이 없는 세션은 주지 않는다', () => {
    expect(listSessionStates(db, { now: NOW, activeSince: 0 })).toEqual([]);
    event('Stop', NOW - 10 * MIN);
    expect(listSessionStates(db, { now: NOW, activeSince: NOW - 9 * MIN })).toEqual([]);
  });
});
