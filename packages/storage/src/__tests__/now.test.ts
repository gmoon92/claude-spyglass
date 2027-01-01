/** 지금 내가 움직일 일(queries/now.ts) */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getNow } from '../queries/now';
import { bringBack, putAway } from '../queries/now-away';

const MIN = 60_000;
const NOW = 10_000 * MIN;
let db: Database;
let seq = 0;

function session(id: string, role: string | null = null, terminal: string | null = null): void {
  db.query("INSERT INTO sessions (id, project_name, started_at, hub_role, orca_terminal) VALUES (?, 'shop', 0, ?, ?)").run(id, role, terminal);
}
function event(sessionId: string, type: string, at: number, payload: object = {}, from: { cwd?: string; source?: string } = {}): void {
  db.query('INSERT INTO claude_events (event_id, event_type, session_id, timestamp, payload, cwd, source) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(`e-${++seq}`, type, sessionId, at, JSON.stringify(payload), from.cwd ?? null, from.source ?? null);
}
function request(sessionId: string, type: string, at: number, extra: { turn?: string; tool?: string; detail?: string; preview?: string; origin?: string } = {}): void {
  db.query(`INSERT INTO requests (id, session_id, timestamp, type, event_type, turn_id, tool_name, tool_detail, preview, prompt_origin)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(`r-${++seq}`, sessionId, at, type, type === 'tool_call' ? 'tool' : type, extra.turn ?? null, extra.tool ?? null, extra.detail ?? null,
      extra.preview ?? null, type === 'prompt' ? extra.origin ?? 'human' : null);
}
const failure = (sessionId: string, at: number, command: string, error = 'Exit code 1\ncat: sales.csv: No such file or directory'): void =>
  event(sessionId, 'PostToolUseFailure', at, { tool_name: 'Bash', error, tool_input: { command, description: '판매 표를 읽는다' } });
const read = (since = NOW - 180 * MIN) => getNow(db, { now: NOW, since });

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

describe('나를 기다리는 일', () => {
  it('허락은 하려는 일과 그 턴을 준다', () => {
    session('s1');
    request('s1', 'prompt', NOW - 5 * MIN, { turn: 't1' });
    event('s1', 'PermissionRequest', NOW - 4 * MIN, { tool_name: 'Bash', tool_input: { command: 'rm -r out', description: '결과 폴더 지우기' } });
    expect(read().waiting).toEqual([{
      key: 'permission:s1', kind: 'permission', sessionId: 's1', project: 'shop', projectAliasNo: null, folder: null, at: NOW - 4 * MIN, turnId: 't1', tool: 'Bash',
      text: 'rm -r out', cause: null, tries: [], questions: [], count: 1,
    }]);
  });

  it('물음은 글과 고를 답을 준다', () => {
    session('s1');
    event('s1', 'PermissionRequest', NOW - MIN, {
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [{ question: '표를 어떻게 나눌까요?', options: [{ label: '달마다' }, { label: '분기마다' }] }] },
    });
    expect(read().waiting).toMatchObject([{
      key: 'question:s1', kind: 'question', text: '표를 어떻게 나눌까요?', questions: [{ text: '표를 어떻게 나눌까요?', choices: ['달마다', '분기마다'] }],
    }]);
  });

  it('물음과 명령은 비밀값을 가린 뒤 4,000자에서 자른다', () => {
    const key = 'sk-sample-not-real-0123456789';
    session('s1');
    session('s2');
    event('s1', 'PermissionRequest', NOW - MIN, { tool_name: 'Bash', tool_input: { command: `${'가'.repeat(3_990)} ${key}` } });
    event('s2', 'PermissionRequest', NOW - MIN, { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: `${key} 를 쓸까요?`, options: [{ label: `${key} 로` }] }] } });
    const of = (id: string) => read().waiting.find((w) => w.sessionId === id);
    expect(of('s1')?.text).toBe(`${'가'.repeat(3_990)} [가림]`);
    expect(of('s2')).toMatchObject({ text: '[가림] 를 쓸까요?', questions: [{ text: '[가림] 를 쓸까요?', choices: ['[가림] 로'] }] });
  });

  it('하루를 넘긴 물음과 워커의 물음은 올리지 않는다', () => {
    session('old');
    session('w', 'worker');
    event('old', 'PermissionRequest', NOW - (24 * 60 + 1) * MIN, { tool_name: 'Bash' });
    event('w', 'PermissionRequest', NOW - MIN, { tool_name: 'Bash' });
    expect(read().waiting).toEqual([]);
  });

  it('허락, 물음 차례로 세우고 같은 종류는 오래된 것부터다', () => {
    for (const [id, at, tool] of [['q', 9, 'AskUserQuestion'], ['new', 2, 'Bash'], ['old', 5, 'Bash']] as const) {
      session(id);
      event(id, 'PermissionRequest', NOW - at * MIN, { tool_name: tool });
    }
    expect(read().waiting.map((w) => w.sessionId)).toEqual(['old', 'new', 'q']);
  });

  it('폴더는 대화 창을 연 폴더의 이름이다. 작업하며 옮긴 폴더와 압축 때의 폴더가 아니다', () => {
    session('s1');
    event('s1', 'SessionStart', NOW - 60 * MIN, {}, { cwd: '/w/shop-web', source: 'startup' });
    event('s1', 'SessionStart', NOW - 30 * MIN, {}, { cwd: '/w/shop-web/src', source: 'compact' });
    event('s1', 'PermissionRequest', NOW - MIN, { tool_name: 'Bash' }, { cwd: '/w/shop-web/src/cart' });
    expect(read().waiting[0].folder).toBe('shop-web');
  });

  it('창을 연 기록이 없으면 마지막 작업 폴더를 쓴다', () => {
    session('s1');
    event('s1', 'PermissionRequest', NOW - MIN, { tool_name: 'Bash' }, { cwd: '/w/shop-api/' });
    expect(read().waiting[0].folder).toBe('shop-api');
  });

  it('역할 표시 없이 Orca 터미널에서 도는 대화는 내 대화다', () => {
    session('s1', null, 'term-1');
    event('s1', 'PermissionRequest', NOW - MIN, { tool_name: 'Bash' });
    expect(read().waiting).toHaveLength(1);
  });
});

describe('막힘', () => {
  const failThrice = (sessionId: string): void => {
    failure(sessionId, NOW - 6 * MIN, 'cat sales.csv');
    failure(sessionId, NOW - 5 * MIN, 'cat data/sales.csv');
    failure(sessionId, NOW - 4 * MIN, 'cat sales.csv');
  };

  it('막힌 채 답을 마친 대화는 끝난 대화로 또 올리지 않는다', () => {
    session('s1');
    request('s1', 'prompt', NOW - 7 * MIN);
    failThrice('s1');
    event('s1', 'Stop', NOW - 3 * MIN);
    expect(read().waiting).toHaveLength(1);
    expect(read().finished.rows).toEqual([]);
  });

  it('세 번 이어 실패하고 멈춘 대화는 까닭과 해 본 일을 준다', () => {
    session('s1');
    request('s1', 'prompt', NOW - 7 * MIN, { turn: 't1' });
    failThrice('s1');
    event('s1', 'Stop', NOW - 3 * MIN);
    expect(read().waiting).toMatchObject([{
      key: 'stuck:s1:Bash', kind: 'stuck', at: NOW - 4 * MIN, turnId: 't1', tool: 'Bash', cause: { kind: 'missing-path', word: 'sales.csv' },
      text: 'cat: sales.csv: No such file or directory', tries: ['cat sales.csv', 'cat data/sales.csv'], count: 3, stopped: true,
    }]);
  });

  it.each([
    ['Traceback (most recent call last):\n  File "a.py", line 1\nFileNotFoundError: [Errno 2] No such file or directory: \'/w/in/plan.csv\'', 'missing-path', 'plan.csv'],
    ["Error: ENOENT: no such file or directory, open '/w/in/plan.csv'", 'missing-path', 'plan.csv'],
    ['(eval):cd:1: no such file or directory: /w/reports/', 'missing-path', 'reports'],
    ['File does not exist.', 'missing-path', 'sheet.md'],
    ['(eval):1: no matches found: /w/*.csv', 'no-glob-match', '*.csv'],
    ["Traceback (most recent call last):\n  File \"a.py\", line 1\nKeyError: 'amount'", 'unexpected-data', 'amount'],
  ])('까닭의 낱말을 오류에서 읽는다: %s', (error, kind, word) => {
    session('s1');
    for (const at of [6, 5, 4]) event('s1', 'PostToolUseFailure', NOW - at * MIN, { tool_name: 'Read', error, tool_input: { file_path: '/w/in/sheet.md' } });
    expect(read().waiting[0].cause).toEqual({ kind, word } as never);
  });

  it('모르는 까닭이면 마지막 오류 한 줄을 주고, 오류 글이 없으면 지어내지 않는다', () => {
    session('s1');
    session('s2');
    for (const at of [6, 5, 4]) {
      failure('s1', NOW - at * MIN, 'git push', 'Exit code 1\nfatal: remote refused');
      failure('s2', NOW - at * MIN, 'git push', 'Exit code 2');
    }
    const of = (id: string) => read().waiting.find((w) => w.sessionId === id);
    expect(of('s1')).toMatchObject({ cause: null, text: 'fatal: remote refused' });
    expect(of('s2')).toMatchObject({ cause: null, text: null, tries: ['git push'] });
  });

  it('답을 마치지 않았으면 멈췄다고 하지 않는다. 작업 중에는 되풀이하지 않고, 치우면 작업 중으로 돌아간다', () => {
    session('s1');
    request('s1', 'prompt', NOW - 7 * MIN);
    failThrice('s1');
    const { waiting, running } = read();
    expect([waiting.map((w) => [w.kind, w.stopped]), running]).toEqual([[['stuck', undefined]], []]);
    putAway(db, { kind: 'stuck', key: waiting[0].key, at: waiting[0].at });
    expect(read()).toMatchObject({ waiting: [], running: [{ sessionId: 's1' }] });
  });

  it('그 뒤로 다른 일을 해냈거나 새로 말을 걸었으면 막힌 것이 아니다', () => {
    session('s1');
    session('s2');
    failThrice('s1');
    failThrice('s2');
    request('s1', 'tool_call', NOW - 3 * MIN, { tool: 'Read' });
    request('s2', 'prompt', NOW - 3 * MIN);
    expect(read().waiting).toEqual([]);
  });

  it('허락을 기다리는 대화는 막힘으로 또 올리지 않고, 기다림이 막힘보다 먼저다', () => {
    session('s1');
    session('s2');
    failThrice('s1');
    event('s1', 'PermissionRequest', NOW - MIN, { tool_name: 'Bash' });
    failThrice('s2');
    expect(read().waiting.map((w) => w.key)).toEqual(['permission:s1', 'stuck:s2:Bash']);
  });
});

describe('그사이 끝난 대화', () => {
  it('마지막 답의 첫 문장과 고친 파일 수를 준다', () => {
    session('s1');
    request('s1', 'prompt', NOW - 20 * MIN, { turn: 't1' });
    for (const detail of ['/w/a.md', '/w/a.md', '/w/b.md', '/private/tmp/c.md']) request('s1', 'tool_call', NOW - 15 * MIN, { tool: 'Write', detail });
    request('s1', 'response', NOW - 10 * MIN, { turn: 't1', preview: '## **표를 만들었습니다.** 두 파일입니다.\n\n- a.md' });
    event('s1', 'Stop', NOW - 10 * MIN);
    expect(read().finished).toEqual({
      rows: [{ key: 'finished:s1', sessionId: 's1', project: 'shop', projectAliasNo: null, at: NOW - 10 * MIN, turnId: 't1', answer: '표를 만들었습니다.', files: 2 }],
      more: 0, workers: 0,
    });
  });

  it('마지막으로 한 말 뒤에 한 일이 더 있으면 답으로 적지 않는다. 막힌 일도 한 일이고, 하위 에이전트가 한 일은 아니다', () => {
    for (const id of ['s1', 's2', 's3']) {
      session(id);
      request(id, 'prompt', NOW - 20 * MIN);
      request(id, 'response', NOW - 12 * MIN, { preview: '이제 표를 고치겠습니다.' });
      event(id, 'Stop', NOW - 10 * MIN);
    }
    request('s1', 'tool_call', NOW - 11 * MIN, { tool: 'Edit', detail: '/w/a.md' });
    failure('s2', NOW - 11 * MIN, 'cat sales.csv');
    request('s3', 'tool_call', NOW - 11 * MIN, { tool: 'Read', detail: '/w/a.md' });
    db.query("UPDATE requests SET agent_id = 'sub' WHERE session_id = 's3' AND type = 'tool_call'").run();
    const { rows } = read().finished;
    expect(Object.fromEntries(rows.map((r) => [r.sessionId, r.answer]))).toEqual({ s1: null, s2: null, s3: '이제 표를 고치겠습니다.' });
  });

  it('답한 지 5분이 안 된 대화는 끝남에도 도는 중에도 없고 따로 알린다. 워커는 알리지 않는다', () => {
    for (const id of ['s1', 'w']) {
      session(id, id === 'w' ? 'worker' : null);
      request(id, 'prompt', NOW - 20 * MIN);
      event(id, 'Stop', NOW - 5 * MIN + 1);
    }
    expect(read()).toMatchObject({ finished: { rows: [], more: 0, workers: 0 }, running: [], settling: ['s1'] });
    expect(getNow(db, { now: NOW + 1, since: 0 })).toMatchObject({ finished: { rows: [{ sessionId: 's1' }], workers: 1 }, settling: [] });
  });

  it('내가 말을 건 대화만 새것부터 다섯 줄, 나머지는 수로, 워커는 따로 센다', () => {
    for (let i = 1; i <= 7; i++) {
      session(`s${i}`);
      request(`s${i}`, 'prompt', NOW - 100 * MIN);
      event(`s${i}`, 'Stop', NOW - (10 + i) * MIN);
    }
    session('auto');
    request('auto', 'prompt', NOW - 100 * MIN, { origin: 'auto' });
    event('auto', 'Stop', NOW - 10 * MIN);
    session('w', 'worker');
    event('w', 'Stop', NOW - 10 * MIN);
    const { rows, more, workers } = read().finished;
    expect(rows.map((r) => r.sessionId)).toEqual(['s1', 's2', 's3', 's4', 's5']);
    expect({ more, workers }).toEqual({ more: 2, workers: 1 });
  });

  it('마지막으로 본 때보다 먼저 끝난 대화와 닫은 대화는 빠진다', () => {
    for (const id of ['seen', 'closed']) {
      session(id);
      request(id, 'prompt', NOW - 100 * MIN);
    }
    event('seen', 'Stop', NOW - 20 * MIN);
    event('closed', 'Stop', NOW - 8 * MIN);
    db.run("UPDATE sessions SET ended_at = ? WHERE id = 'closed'", [NOW]);
    expect(read(NOW - 10 * MIN).finished).toEqual({ rows: [], more: 0, workers: 0 });
  });
});

it('도는 대화는 지금 하는 일을 주고, 입력만 받았으면 모른다고 준다', () => {
  session('s1');
  session('s2');
  request('s1', 'tool_call', NOW - MIN, { tool: 'Read', detail: '/w/a.md' });
  request('s2', 'prompt', NOW - 2 * MIN);
  expect(read().running).toEqual([
    { sessionId: 's1', project: 'shop', projectAliasNo: null, at: NOW - MIN, doing: '/w/a.md' },
    { sessionId: 's2', project: 'shop', projectAliasNo: null, at: NOW - 2 * MIN, doing: null },
  ]);
});

describe('치우기', () => {
  beforeEach(() => {
    session('s1');
    request('s1', 'prompt', NOW - 100 * MIN);
    event('s1', 'PermissionRequest', NOW - 5 * MIN, { tool_name: 'Bash' });
  });

  it('치운 줄은 빠지고 되돌리면 다시 나온다', () => {
    const [{ kind, key }] = read().waiting;
    putAway(db, { kind, key, at: NOW });
    expect(read().waiting).toEqual([]);
    expect(bringBack(db, kind, key)).toBe(true);
    expect(read().waiting).toHaveLength(1);
  });

  it('치운 뒤 같은 대화가 다시 물으면 다시 나온다', () => {
    const [{ kind, key }] = read().waiting;
    putAway(db, { kind, key, at: NOW - 4 * MIN });
    request('s1', 'prompt', NOW - 3 * MIN);
    event('s1', 'PermissionRequest', NOW - 2 * MIN, { tool_name: 'Bash' });
    expect(read().waiting).toMatchObject([{ key, at: NOW - 2 * MIN }]);
  });

  it('치운 끝난 대화는 나머지 수에서도 빠진다', () => {
    for (let i = 2; i <= 7; i++) {
      session(`s${i}`);
      request(`s${i}`, 'prompt', NOW - 100 * MIN);
      event(`s${i}`, 'Stop', NOW - (10 + i) * MIN);
    }
    putAway(db, { kind: 'finished', key: 'finished:s2', at: NOW });
    const { rows, more } = read().finished;
    expect(rows.map((r) => r.sessionId)).toEqual(['s3', 's4', 's5', 's6', 's7']);
    expect(more).toBe(0);
  });
});
