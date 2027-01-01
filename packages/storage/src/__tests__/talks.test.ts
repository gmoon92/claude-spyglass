/** 대화 목록(GET /api/talks 의 조회) — 읽을 것이 있는 내 대화만 새것부터, 상태와 마지막 답을 바르게 주는가. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { answerParts } from '../queries/answer-text';
import { FIND_RECOUNT } from '../queries/find-texts';
import { putAway } from '../queries/now-away';
import { createRequest } from '../queries/request/write';
import { getTalk, listTalks } from '../queries/talks';
import { drainRecountQueue } from '../queries/usage/recount-queue';

const MIN = 60_000;
const NOW = new Date(2026, 11, 20, 12).getTime();
let db: Database;
let seq = 0;

const session = (id: string, { role = null, ended = null }: { role?: string | null; ended?: number | null } = {}): void => {
  db.query("INSERT INTO sessions (id, project_name, started_at, hub_role, ended_at) VALUES (?, 'shop', 0, ?, ?)").run(id, role, ended);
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
const done = (id: string, at: number, o: { role?: string; ended?: number } = {}): void => {
  session(id, o);
  say(id, at - 2);
  answer(id, at - 1);
  event(id, 'Stop', at);
};
const list = (o: { before?: string; limit?: number } = {}) => {
  drainRecountQueue(db, [FIND_RECOUNT], 10_000, (_kind, err) => { if (err) throw err; });
  return listTalks(db, { now: NOW, limit: 20, ...o });
};
const ids = (): string[] => list().rows.map((r) => r.sessionId);

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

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

describe('상태', () => {
  const stateOf = (id: string) => list().rows.find((r) => r.sessionId === id)!.state;

  it('답을 마쳤으면 창을 닫은 뒤에도 answered 다', () => {
    done('open', NOW - MIN);
    done('closed', NOW - 90 * MIN, { ended: NOW - 80 * MIN });
    event('closed', 'SessionEnd', NOW - 80 * MIN);
    expect([stateOf('open'), stateOf('closed')]).toEqual(['answered', 'answered']);
  });

  it('새 부탁을 하는 중이면 running, 그러다 끊겼으면 null 이다', () => {
    done('busy', NOW - 5 * MIN);
    say('busy', NOW - MIN);
    done('cut', NOW - 90 * MIN, { ended: NOW - 80 * MIN });
    say('cut', NOW - 85 * MIN);
    event('cut', 'SessionEnd', NOW - 80 * MIN);
    expect([stateOf('busy'), stateOf('cut')]).toEqual(['running', null]);
  });

  it('허락을 물었으면 까닭을 함께 주고, 「지금」에서 치운 뒤와 30분이 지난 뒤에도 그대로다', () => {
    const ask = { tool_name: 'Bash', tool_input: { command: 'rm old.ts' } };
    for (const [id, at] of [['now', NOW - MIN], ['long', NOW - 60 * MIN]] as const) {
      done(id, at - MIN);
      event(id, 'PermissionRequest', at, ask, '/repo/shop-web');
    }
    putAway(db, { kind: 'permission', key: 'permission:now', at: NOW });
    expect(list().rows).toMatchObject(['now', 'long'].map((sessionId) => ({
      sessionId, state: 'permission', folder: 'shop-web', waiting: { kind: 'permission', tool: 'Bash', text: 'rm old.ts' },
    })));
  });

  it('같은 도구가 이어 실패한 채 멈췄으면 stuck 이다', () => {
    done('s', NOW - 10 * MIN);
    for (let i = 3; i > 0; i--) event('s', 'PostToolUseFailure', NOW - i * MIN, { tool_name: 'Bash', error: 'Exit code 1\nboom', tool_input: { command: 'bun x' } });
    expect(list().rows[0]).toMatchObject({ state: 'stuck', waiting: { kind: 'stuck', count: 3 } });
  });
});

describe('마지막 답', () => {
  it('하위 에이전트의 답이 아니라 나에게 한 답이다', () => {
    done('a', NOW - 5 * MIN);
    answer('a', NOW - 4 * MIN, '하위 에이전트가 한 말', 'agent-1');
    expect(list().rows[0]).toMatchObject({ answer: '표를 만들었습니다.', rest: null });
  });

  it('첫 문장과 그 뒤를 가르고, 꾸밈과 표와 코드는 뺀다', () => {
    expect(answerParts('## **표를 고쳤습니다.** 값은 그대로입니다.\n\n| a | b |\n|---|---|\n\n- `x.ts` 를 바꿈\n```ts\nconst a = 1;\n```\n끝')).toEqual({
      first: '표를 고쳤습니다.', rest: '값은 그대로입니다. x.ts 를 바꿈 끝',
    });
    expect(answerParts('| a |\n|---|')).toEqual({ first: null, rest: null });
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
