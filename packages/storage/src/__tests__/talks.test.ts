/** 대화 목록(GET /api/talks 의 조회) — 읽을 것이 있는 내 대화만 새것부터, 상태와 마지막 답을 바르게 주는가. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { answerParts } from '../queries/answer-text';
import { FIND_RECOUNT } from '../queries/find-texts';
import { putAway } from '../queries/now-away';
import { createRequest } from '../queries/request/write';
import { countTalkFolds, findTalkProject, getTalk, listTalks } from '../queries/talks';
import { drainRecountQueue } from '../queries/usage/recount-queue';

const MIN = 60_000;
const NOW = new Date(2026, 11, 20, 12).getTime();
let db: Database;
let seq = 0;

const session = (id: string, { role = null, ended = null, project = 'shop' }: { role?: string | null; ended?: number | null; project?: string } = {}): void => {
  db.query('INSERT INTO sessions (id, project_name, started_at, hub_role, ended_at) VALUES (?, ?, 0, ?, ?)').run(id, project, role, ended);
};
const add = (session_id: string, at: number, p: Partial<Parameters<typeof createRequest>[1]>): void => {
  createRequest(db, { id: `r${seq++}`, session_id, turn_id: `${session_id}-t`, timestamp: at, type: 'prompt', ...p });
};
const say = (id: string, at: number, preview = '표를 만들어 줘'): void => add(id, at, { prompt_origin: 'human', preview });
const answer = (id: string, at: number, preview = '표를 만들었습니다.', agent_id?: string): void => add(id, at, { type: 'response', preview, agent_id });
const event = (id: string, type: string, at: number, payload: object = {}, cwd: string | null = null): void => {
  db.query('INSERT INTO claude_events (event_id, event_type, session_id, timestamp, payload, cwd) VALUES (?, ?, ?, ?, ?, ?)')
    .run(`e${seq++}`, type, id, at, JSON.stringify(payload), cwd);
};
/** 묻고 답을 받은 대화. */
const done = (id: string, at: number, o: { role?: string; ended?: number; project?: string } = {}): void => {
  session(id, o);
  say(id, at - 2);
  answer(id, at - 1);
  event(id, 'Stop', at);
};
const list = (o: { sort?: 'recent' | 'full'; before?: string; limit?: number; project?: string; group?: 'open' | 'once' | 'given' } = {}) => {
  drainRecountQueue(db, [FIND_RECOUNT], 10_000, (_kind, err) => { if (err) throw err; });
  return listTalks(db, { now: NOW, limit: 20, ...o });
};
const ids = (): string[] => list().rows.map((r) => r.sessionId);

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

it('한 번 묻고 하루가 지난 대화와 맡긴 대화는 따로 묶고, 수는 그 묶음의 줄 수다', () => {
  const DAY = 24 * 60 * MIN;
  done('today', NOW - MIN);
  done('once', NOW - 2 * DAY);
  done('twice', NOW - 2 * DAY);
  say('twice', NOW - 2 * DAY + 1, '합계도 넣어 줘');
  done('worker', NOW - MIN, { role: 'worker' });
  const of = (group: 'open' | 'once' | 'given'): string[] => list({ group }).rows.map((r) => r.sessionId);
  expect([of('open'), of('once'), of('given'), ids()]).toEqual([['today', 'twice'], ['once'], ['worker'], ['today', 'twice', 'once']]);
  expect(countTalkFolds(db, { now: NOW })).toEqual({ once: 1, given: 1 });
});

it('컨텍스트가 많이 찬 순이면 가장 찬 대화가 첫 줄이고, 모르는 대화는 최근 순으로 맨 뒤다. 쪽을 넘겨도 빠지거나 겹치지 않는다', () => {
  const call = (id: string, at: number, tokens: number): void => {
    db.query(`INSERT INTO api_calls (call_key, session_id, ts, model, agent_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens, estimated, is_error, is_stream)
      VALUES (?, ?, ?, 'fake-model', '', ?, 1, 0, 0, 1, 0, 0)`).run(`h|${id}${at}`, id, at, tokens);
  };
  ['none-old', 'half', 'most', 'none-new', 'little'].forEach((id, i) => done(id, NOW - (9 - i) * MIN));
  call('half', NOW - 8 * MIN, 100_000);
  call('most', NOW - 8 * MIN, 10_000);
  call('most', NOW - 7 * MIN, 180_000);
  call('little', NOW - 5 * MIN, 2_000);
  const all = list({ sort: 'full' }).rows;
  expect(all.map((r) => [r.sessionId, r.full])).toEqual([['most', 0.9], ['half', 0.5], ['little', 0.01], ['none-new', null], ['none-old', null]]);
  const first = list({ sort: 'full', limit: 2 });
  const second = list({ sort: 'full', limit: 2, before: first.next! });
  const third = list({ sort: 'full', limit: 2, before: second.next! });
  expect([first, second, third].map((p) => p.rows.map((r) => r.sessionId))).toEqual([['most', 'half'], ['little', 'none-new'], ['none-old']]);
  expect(third.next).toBeNull();
});

describe('목록에 드는 대화', () => {
  it('내가 말을 건 대화만 준다. 워커와 스크립트가 넣은 말의 대화는 뺀다', () => {
    done('mine', NOW - MIN);
    done('worker', NOW - MIN, { role: 'worker' });
    done('script', NOW - MIN);
    db.run(`INSERT INTO proxy_requests (id, timestamp, method, path, session_id, client_user_agent)
      VALUES ('x', 1, 'POST', '/v1/messages', 'script', 'claude-cli/2.1 (external, sdk-cli)')`);
    session('auto');
    add('auto', NOW - MIN, { prompt_origin: 'auto', preview: '<알림>' });
    expect(ids()).toEqual(['mine']);
  });

  it('답을 받지 못하고 끝났거나 30분 넘게 조용한 대화는 뺀다. 방금 물은 대화는 준다', () => {
    session('closed', { ended: NOW - MIN });
    say('closed', NOW - 2 * MIN);
    session('silent');
    say('silent', NOW - 31 * MIN);
    session('asking');
    say('asking', NOW - MIN);
    expect(ids()).toEqual(['asking']);
  });

  it('새것부터 주고 next 로 겹침 없이 이어진다. 열어만 둔 창의 기록은 차례를 바꾸지 않는다', () => {
    done('a', NOW - 300 * MIN);
    done('b', NOW - 200 * MIN);
    done('c', NOW - 200 * MIN);
    event('a', 'ConfigChange', NOW - MIN);
    const first = list({ limit: 2 });
    expect(first.rows.map((r) => r.sessionId)).toEqual(['c', 'b']);
    const second = list({ limit: 2, before: first.next! });
    expect([second.rows.map((r) => r.sessionId), second.next]).toEqual([['a'], null]);
  });
});

describe('프로젝트', () => {
  const match = (q: string): string | null => { list(); return findTalkProject(db, NOW, q); };
  beforeEach(() => {
    done('a', NOW - 4 * MIN, { project: 'Shop-web' });
    done('b', NOW - 3 * MIN, { project: 'my-shop' });
    done('c', NOW - 2 * MIN, { project: 'old-blog' });
    done('d', NOW - MIN, { project: 'shop' });
    db.run("INSERT INTO project_aliases (alias, project_name) VALUES ('old-blog', 'notes')");
  });

  it('그 프로젝트의 대화만 준다. 합친 이름과 옛 이름이 같다', () => {
    expect(list({ project: 'shop' }).rows.map((r) => r.sessionId)).toEqual(['d']);
    for (const project of ['notes', 'old-blog']) expect(list({ project }).rows).toMatchObject([{ sessionId: 'c', project: 'notes' }]);
    expect(list({ project: '없음' })).toEqual({ rows: [], next: null });
  });

  it('이름이 똑같은 것, 그 말로 시작하는 것, 든 것 순으로 하나를 찾는다. 영문은 크고 작음을 가리지 않는다', () => {
    expect(['SHOP', 'shop-', 'hop', 'blog', 'notes'].map(match)).toEqual(['shop', 'Shop-web', 'shop', 'notes', 'notes']);
    expect(['', ' ', 's', '없음', 'shop 합계'].map(match)).toEqual([null, null, null, null, null]);
  });

  it('목록에 보일 대화가 없는 프로젝트는 찾지 않는다', () => {
    done('worker', NOW, { project: 'bots', role: 'worker' });
    session('closed', { project: 'bots', ended: NOW - MIN });
    say('closed', NOW - 2 * MIN);
    expect(match('bots')).toBeNull();
  });
});

describe('남은 할 일', () => {
  const todo = (id: string, task: string, at: number, subject: string): void => {
    event(id, 'TaskCreated', at, { task_id: task, task_subject: subject });
    db.query('UPDATE claude_events SET task_id = ? WHERE session_id = ? AND timestamp = ?').run(task, id, at);
  };

  it('멈춘 대화에 끝내지 않은 할 일이 있으면 함께 준다. 도는 대화와 치운 것은 null 이다', () => {
    for (const [id, at] of [['left', NOW - 90 * MIN], ['away', NOW - 91 * MIN], ['busy', NOW - 2 * MIN], ['none', NOW - 92 * MIN]] as const) {
      done(id, at);
      if (id !== 'none') todo(id, '1', at - 1, '시험 쓰기');
    }
    putAway(db, { kind: 'todo', key: 'todo:away', at: NOW });
    expect(list().rows.map((r) => [r.sessionId, r.left?.items ?? null])).toEqual([['busy', null], ['left', ['시험 쓰기']], ['away', null], ['none', null]]);
  });
});

describe('상태', () => {
  const stateOf = (id: string) => list().rows.find((r) => r.sessionId === id)!.state;

  it('답을 마쳤으면 answered, 창을 닫았으면 ended 다', () => {
    done('open', NOW - MIN);
    done('closed', NOW - 90 * MIN, { ended: NOW - 80 * MIN });
    event('closed', 'SessionEnd', NOW - 80 * MIN);
    expect([stateOf('open'), stateOf('closed')]).toEqual(['answered', 'ended']);
  });

  it('새 부탁을 하는 중이면 running, 그러다 기록이 끊겼으면 stopped, 창을 닫았으면 ended 다', () => {
    done('busy', NOW - 5 * MIN);
    say('busy', NOW - MIN);
    done('cut', NOW - 90 * MIN, { ended: NOW - 80 * MIN });
    say('cut', NOW - 85 * MIN);
    event('cut', 'SessionEnd', NOW - 80 * MIN);
    done('quiet', NOW - 90 * MIN);
    say('quiet', NOW - 31 * MIN);
    expect(list().rows.map((r) => [r.sessionId, r.state, r.live])).toEqual([['busy', 'running', true], ['quiet', 'stopped', false], ['cut', 'ended', false]]);
  });

  it('허락을 물었으면 하루까지 까닭을 함께 준다. 「지금」에서 치웠거나 하루를 넘겼으면 없다', () => {
    const ask = { tool_name: 'Bash', tool_input: { command: 'rm old.ts' } };
    for (const [id, at] of [['now', NOW - MIN], ['long', NOW - 60 * MIN], ['away', NOW - 61 * MIN], ['old', NOW - 25 * 60 * MIN]] as const) {
      done(id, at - MIN);
      add(id, at - 1, { type: 'tool_call', event_type: 'pre_tool', tool_name: 'Bash', tool_detail: 'rm old.ts' });
      event(id, 'PermissionRequest', at, ask, '/repo/shop-web');
    }
    putAway(db, { kind: 'permission', key: 'permission:away', at: NOW });
    const asked = { state: 'waiting', live: true, folder: 'shop-web', waiting: { kind: 'permission', tool: 'Bash', text: 'rm old.ts' } };
    const none = { folder: 'shop-web', waiting: null };
    expect(list().rows).toMatchObject([
      { sessionId: 'now', ...asked }, { sessionId: 'long', ...asked }, { sessionId: 'away', state: 'waiting', live: true, ...none }, { sessionId: 'old', state: 'stopped', live: false, ...none },
    ]);
  });

  it('같은 도구가 이어 실패하면 stuck 이다. 답을 마치고 서야 멈춘 것이고, 그 전에는 아직 일하는 것이다', () => {
    done('s', NOW - 10 * MIN);
    for (let i = 3; i > 0; i--) event('s', 'PostToolUseFailure', NOW - i * MIN, { tool_name: 'Bash', error: 'Exit code 1\nboom', tool_input: { command: 'bun x' } });
    expect(list().rows[0]).toMatchObject({ state: 'stuck', live: true, waiting: { kind: 'stuck', count: 3 } });
    expect(list().rows[0]!.waiting!.stopped).toBeUndefined();
    event('s', 'Stop', NOW - 1);
    expect(list().rows[0]).toMatchObject({ state: 'stuck', live: false, waiting: { stopped: true } });
  });
});

describe('마지막 답', () => {
  it('하위 에이전트의 답이 아니라 나에게 한 답이다', () => {
    done('a', NOW - 5 * MIN);
    answer('a', NOW - 4 * MIN, '하위 에이전트가 한 말', 'agent-1');
    expect(list().rows[0]).toMatchObject({ answer: '표를 만들었습니다.', rest: null });
  });

  it('마지막 말 뒤에 한 일이 더 있으면 일하는 도중의 말이라 답이 아니다. 대화는 그대로 보인다', () => {
    done('a', NOW - 50 * MIN);
    add('a', NOW - 49 * MIN, { type: 'tool_call', event_type: 'tool', tool_name: 'Bash', agent_id: 'agent-1' });
    event('a', 'PostToolUseFailure', NOW - 48 * MIN, { tool_name: 'Bash', is_interrupt: true });
    expect(list().rows[0]).toMatchObject({ answer: '표를 만들었습니다.' });
    event('a', 'PostToolUseFailure', NOW - 47 * MIN, { tool_name: 'Bash', error: '거절됨' });
    expect(list().rows[0]).toMatchObject({ sessionId: 'a', answer: null, rest: null });
    answer('a', NOW - 46 * MIN, '다시 만들었습니다.');
    expect(list().rows[0]).toMatchObject({ answer: '다시 만들었습니다.' });
    add('a', NOW - 45 * MIN, { type: 'tool_call', event_type: 'tool', tool_name: 'Bash' });
    expect(list().rows[0]).toMatchObject({ sessionId: 'a', answer: null, rest: null });
  });

  it('첫 문장과 그 뒤를 가르고, 꾸밈과 표와 코드는 뺀다', () => {
    expect(answerParts('## **표를 고쳤습니다.** 값은 그대로입니다.\n\n| a | b |\n|---|---|\n\n- `x.ts` 를 바꿈\n```ts\nconst a = 1;\n```\n끝')).toEqual({
      first: '표를 고쳤습니다.', rest: '값은 그대로입니다. x.ts 를 바꿈 끝',
    });
    expect(answerParts('| a |\n|---|')).toEqual({ first: null, rest: null });
    const body = `${'Ab1c'.repeat(16)}\n`.repeat(6);
    for (const key of [`-----BEGIN PRIVATE KEY-----\n${body}-----END PRIVATE KEY-----\n여기까지입니다.`, `-----BEGIN PRIVATE KEY-----\n${body}`]) {
      expect(JSON.stringify(answerParts(key))).not.toContain('Ab1c');
    }
  });

  it('긴 글은 문장 끝에서 자른다', () => {
    const { rest } = answerParts(`첫 문장. ${'이 문장은 이어집니다. '.repeat(60)}`);
    expect(rest!.length).toBeLessThanOrEqual(300);
    expect(rest!.endsWith('이어집니다.')).toBe(true);
  });
});

it('목록에서 빼는 대화도 하나씩은 준다. 없는 대화는 null 이다', () => {
  done('worker', NOW - MIN, { role: 'worker' });
  expect(getTalk(db, NOW, 'worker')).toMatchObject({ sessionId: 'worker', state: 'answered', answer: '표를 만들었습니다.' });
  expect(getTalk(db, NOW, 'none')).toBeNull();
});
