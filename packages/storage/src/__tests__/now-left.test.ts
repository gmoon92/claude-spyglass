/** 하다 만 일(queries/now-left.ts) */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { putAway } from '../queries/now-away';
import { listLeft } from '../queries/now-left';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = 20 * DAY;
let db: Database;
let seq = 0;

function session(id: string, { role = null, endedAt = null }: { role?: string | null; endedAt?: number | null } = {}): void {
  db.query("INSERT INTO sessions (id, project_name, started_at, hub_role, ended_at) VALUES (?, 'shop', 0, ?, ?)").run(id, role, endedAt);
}
function event(sessionId: string, type: string, at: number, payload: object = {}, taskId: string | null = null): void {
  db.query('INSERT INTO claude_events (event_id, event_type, session_id, timestamp, payload, task_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(`e-${++seq}`, type, sessionId, at, JSON.stringify(payload), taskId);
}
function create(sessionId: string, n: number, at: number, subject: string | null = `할 일 ${n}`): void {
  event(sessionId, 'TaskCreated', at, subject === null ? {} : { task_subject: subject }, String(n));
  event(sessionId, 'PostToolUse', at, { tool_name: 'TaskCreate' });
}
const complete = (sessionId: string, n: number, at: number): void => event(sessionId, 'TaskCompleted', at, {}, String(n));
/** 도구가 남기는 모양: 「#3 → completed」, 「#3 pending→deleted」, 제목만 고치면 「#3 새 제목」 */
const update = (sessionId: string, detail: string, at: number, input: object = {}): void => {
  const id = `r-${++seq}`;
  db.query(`INSERT INTO requests (id, session_id, timestamp, type, event_type, tool_name, tool_detail) VALUES (?, ?, ?, 'tool_call', 'tool', 'TaskUpdate', ?)`)
    .run(id, sessionId, at, detail);
  db.query('INSERT INTO request_payloads (request_id, payload) VALUES (?, ?)').run(id, JSON.stringify({ tool_input: input }));
};
const ask = (sessionId: string, at: number, tool: string, input: object): void => event(sessionId, 'PermissionRequest', at, { tool_name: tool, tool_input: input });
const read = () => listLeft(db, NOW);

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

describe('끝내지 않은 할 일', () => {
  it('끝내거나 지운 것을 뺀 나머지를 만든 차례로 준다. 지운 것은 모두에도 세지 않는다', () => {
    session('s1');
    for (const n of [1, 2, 3, 4, 5]) create('s1', n, NOW - 90 * MIN + n);
    complete('s1', 1, NOW - 80 * MIN);
    update('s1', '#2 → completed', NOW - 79 * MIN);
    update('s1', '#3 pending→deleted', NOW - 78 * MIN);
    update('s1', '#4 → in_progress', NOW - 77 * MIN);
    expect(read()).toEqual([{
      key: 'todo:s1', kind: 'todo', sessionId: 's1', project: 'shop', projectAliasNo: null, at: NOW - 77 * MIN, left: 2, total: 4, items: ['할 일 4', '할 일 5'],
    }]);
  });

  it('끝낸 것을 다시 열면 남은 일이다', () => {
    session('s1');
    create('s1', 1, NOW - 90 * MIN);
    complete('s1', 1, NOW - 80 * MIN);
    update('s1', '#1 → pending', NOW - 70 * MIN);
    expect(read()).toMatchObject([{ left: 1, total: 1 }]);
  });

  it('번호를 다시 쓰면 새 할 일이다. 앞의 것이 받은 상태를 물려받지 않는다', () => {
    session('s1');
    create('s1', 1, NOW - 90 * MIN, '표 만들기');
    update('s1', '#1 → completed', NOW - 80 * MIN);
    create('s1', 1, NOW - 70 * MIN, '그림 그리기');
    expect(read()).toMatchObject([{ left: 1, total: 2, items: ['그림 그리기'] }]);
  });

  it('번호를 다시 쓰면 열려 있던 앞의 것은 없어진 것이다', () => {
    session('s1');
    create('s1', 1, NOW - 90 * MIN, '표 만들기');
    create('s1', 1, NOW - 70 * MIN, '그림 그리기');
    expect(read()).toMatchObject([{ left: 1, total: 1, items: ['그림 그리기'] }]);
  });

  it('제목만 고친 것은 상태를 바꾸지 않는다. 제목에 화살표가 있어도 같다', () => {
    session('s1');
    create('s1', 1, NOW - 90 * MIN);
    create('s1', 2, NOW - 90 * MIN);
    complete('s1', 1, NOW - 80 * MIN);
    update('s1', '#1 기다림 → pending', NOW - 70 * MIN, { taskId: '1', subject: '기다림 → pending' });
    update('s1', '#2 초안 → completed', NOW - 70 * MIN, { taskId: '2', subject: '초안 → completed' });
    expect(read()).toMatchObject([{ left: 1, total: 2, items: ['초안 → completed'] }]);
  });

  it('제목은 마지막으로 고친 것이다', () => {
    session('s1');
    create('s1', 1, NOW - 90 * MIN, '표 만들기');
    update('s1', '#1 표 만들기(3월)', NOW - 80 * MIN, { taskId: '1', subject: '표 만들기(3월)' });
    update('s1', '#1 pending→in_progress', NOW - 70 * MIN, { taskId: '1', status: 'in_progress' });
    expect(read()).toMatchObject([{ at: NOW - 70 * MIN, items: ['표 만들기(3월)'] }]);
  });

  it('제목 없이 적힌 할 일도 센다', () => {
    session('s1');
    create('s1', 1, NOW - 90 * MIN, null);
    expect(read()).toMatchObject([{ left: 1, total: 1, items: [] }]);
  });

  it('도는 대화, 방금 쉬기 시작한 대화, 워커는 뺀다. 끝낸 대화는 넣는다', () => {
    session('live');
    session('rest');
    session('w', { role: 'worker' });
    session('closed', { endedAt: NOW - 5 * MIN });
    for (const id of ['live', 'rest', 'w', 'closed']) create(id, 1, NOW - 90 * MIN);
    for (const id of ['live', 'w', 'closed']) event(id, 'PostToolUse', NOW - (id === 'w' ? 60 : 6) * MIN);
    event('rest', 'Stop', NOW - 10 * MIN);
    expect(read().map((r) => r.sessionId)).toEqual(['closed']);
  });

  it('이레 안에 만든 것만, 지금 뒤의 기록은 빼고 본다', () => {
    session('s1');
    create('s1', 1, NOW - 8 * DAY);
    create('s1', 2, NOW - 2 * DAY);
    complete('s1', 2, NOW + MIN);
    expect(read()).toMatchObject([{ left: 1, total: 1, items: ['할 일 2'] }]);
  });
});

describe('답하지 않은 물음', () => {
  it('30분을 넘긴 물음은 물은 것 모두를, 허락은 하려던 일을 준다', () => {
    session('q');
    session('p');
    ask('q', NOW - 50 * MIN, 'AskUserQuestion', { questions: [{ question: '표를 나눌까요?' }, { question: '이름은요?' }] });
    ask('p', NOW - 40 * MIN, 'Bash', { command: 'rm -r out', description: '결과 폴더 지우기' });
    expect(read()).toEqual([
      { key: 'question:p', kind: 'question', sessionId: 'p', project: 'shop', projectAliasNo: null, at: NOW - 40 * MIN, left: 1, total: 1, items: ['rm -r out'] },
      { key: 'question:q', kind: 'question', sessionId: 'q', project: 'shop', projectAliasNo: null, at: NOW - 50 * MIN, left: 2, total: 2, items: ['표를 나눌까요?', '이름은요?'] },
    ]);
  });

  it('30분 안의 물음, 답한 물음, 닫은 대화의 물음, 워커의 물음은 뺀다', () => {
    session('new');
    session('answered');
    session('closed', { endedAt: NOW - 40 * MIN });
    session('w', { role: 'worker' });
    ask('new', NOW - 20 * MIN, 'Bash', {});
    for (const id of ['answered', 'closed', 'w']) ask(id, NOW - 50 * MIN, 'Bash', {});
    event('answered', 'PostToolUse', NOW - 45 * MIN);
    expect(read()).toEqual([]);
  });
});

describe('치운 줄', () => {
  it('할 일은 그 뒤로 할 일이 바뀌어야 다시 나온다. 창을 닫는 것으로는 나오지 않는다', () => {
    session('s1');
    create('s1', 1, NOW - 90 * MIN);
    putAway(db, { kind: 'todo', key: 'todo:s1', at: NOW - 80 * MIN });
    event('s1', 'SessionEnd', NOW - 70 * MIN);
    expect(read()).toEqual([]);
    create('s1', 2, NOW - 60 * MIN);
    expect(read()).toMatchObject([{ left: 2 }]);
  });

  it('기다릴 때 허락으로 치운 물음은 30분이 지나도 나오지 않는다', () => {
    session('s1');
    ask('s1', NOW - 50 * MIN, 'Bash', {});
    putAway(db, { kind: 'permission', key: 'permission:s1', at: NOW - 45 * MIN });
    expect(read()).toEqual([]);
  });
});
