/** 대화의 「자세히」 조회 — 부탁마다 한 일과 펼친 단계가 기록에 있는 만큼만 나오는가. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { countEditedFiles, getAskDid, getAskSteps, getTalkLengthBars } from '../queries/talk-asks';

let db: Database;
let seq = 0;
const ALL = { from: 0, to: null };

const add = (at: number, p: Partial<Parameters<typeof createRequest>[1]>): void => {
  createRequest(db, { id: `r${seq++}`, session_id: 's', turn_id: 't', timestamp: at, type: 'tool_call', event_type: 'tool', ...p });
};
const tool = (at: number, tool_name: string, tool_detail?: string, p: object = {}): void => add(at, { tool_name, tool_detail, ...p });
const answer = (at: number, preview: string): void => add(at, { type: 'response', event_type: 'assistant_response', preview });
const fail = (at: number, command: string, p: object = {}): void => {
  db.query("INSERT INTO claude_events (event_id, event_type, session_id, timestamp, payload) VALUES (?, 'PostToolUseFailure', 's', ?, ?)")
    .run(`e${seq++}`, at, JSON.stringify({ tool_name: 'Bash', tool_input: { command }, ...p }));
};
const steps = () => getAskSteps(db, 's', ALL).steps;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s', 'shop', 0)");
});
afterEach(() => db.close());

it('고친 파일은 겹치지 않게 세고, 맡긴 일이 고친 것도 세고, 임시 파일은 뺀다', () => {
  tool(1, 'Write', '/p/a.ts');
  tool(2, 'Edit', '/p/a.ts');
  tool(3, 'Edit', '/p/b.ts', { agent_id: 'sub' });
  tool(4, 'Write', '/private/tmp/x.py');
  tool(5, 'Read', '/p/c.ts');
  expect([countEditedFiles(db, 's'), countEditedFiles(db, 'none')]).toEqual([2, 0]);
});

describe('한 일', () => {
  const did = () => Object.fromEntries(getAskDid(db, 's', [{ id: 'a', at: 10 }, { id: 'b', at: 20 }, { id: 'c', at: 30 }]));

  it('부탁마다 가장 큰 일을 준다. 첫 부탁 앞의 일은 버린다', () => {
    tool(5, 'Edit', '/p/old.ts');
    tool(11, 'Read', '/p/a.ts');
    tool(12, 'Edit', '/p/a.ts');
    tool(13, 'Bash', 'ls');
    answer(14, '고쳤습니다.');
    answer(21, '그렇습니다.');
    expect(did()).toEqual({ a: 'edit', b: 'answer' });
  });

  it('임시 파일과 하위 에이전트의 일, 살림 도구는 세지 않는다', () => {
    tool(11, 'Write', '/private/tmp/x.py');
    tool(12, 'Edit', '/p/a.ts', { agent_id: 'sub' });
    tool(13, 'TaskUpdate', '#1 → completed');
    answer(14, '네.');
    expect(did()).toEqual({ a: 'answer' });
  });

  it('해 보다 끝내지 못한 일이 있으면 답만 했다고 하지 않는다', () => {
    tool(11, 'Bash', 'bun test', { event_type: 'pre_tool' });
    answer(12, '실패했습니다.');
    expect(did()).toEqual({});
  });
});

describe('단계', () => {
  it('읽은 파일은 수로 묶고, 고친 파일은 한 번만, 명령은 뜻 있는 첫 줄만 준다', () => {
    tool(1, 'Skill', 'commit');
    tool(2, 'Read', '/p/a.ts');
    tool(3, 'Read', '/p/b.ts');
    tool(4, 'Edit', '/p/src/cart.ts');
    tool(5, 'Edit', '/p/src/cart.ts');
    tool(6, 'Bash', '# 시험', { payload: JSON.stringify({ tool_input: { command: '# 시험\ncd /p && bun test cart\necho 끝' } }) });
    answer(7, '고쳤습니다. 나머지도 봤습니다.');
    expect(getAskSteps(db, 's', ALL)).toEqual({
      steps: [
        { kind: 'skill', name: 'commit' }, { kind: 'read', count: 2, name: null },
        { kind: 'edit', name: 'cart.ts' }, { kind: 'run', text: 'bun test cart' },
      ],
      more: 0, answer: '고쳤습니다.',
    });
  });

  it('하나만 읽었으면 이름을, 이름이 같은 파일을 둘 고쳤으면 폴더도 준다', () => {
    tool(1, 'Read', '/p/a.ts');
    tool(2, 'Edit', '/p/web/index.ts');
    tool(3, 'Write', '/p/server/index.ts');
    expect(steps()).toEqual([{ kind: 'read', count: 1, name: 'a.ts' }, { kind: 'edit', name: 'web/index.ts' }, { kind: 'write', name: 'server/index.ts' }]);
  });

  it('연결 도구는 이름으로 한 번, 물음은 고른 답을 떼고 준다', () => {
    tool(1, 'mcp__chrome__click');
    tool(2, 'mcp__chrome__read');
    tool(3, 'AskUserQuestion', 'Q×2 어느 쪽인가요? → 왼쪽');
    expect(steps()).toEqual([{ kind: 'use', name: 'chrome' }, { kind: 'question', text: '어느 쪽인가요?' }]);
  });

  it('많으면 마지막 것들을 한 차례 그대로 주고, 앞에서 던 수를 준다', () => {
    tool(0, 'Edit', '/p/a.ts');
    for (let i = 1; i <= 202; i++) tool(i, 'Bash', `run ${i}`);
    const r = getAskSteps(db, 's', ALL);
    expect([r.steps.length, r.more, r.steps[0], r.steps.at(-1)]).toEqual([200, 3, { kind: 'run', text: 'run 3' }, { kind: 'run', text: 'run 202' }]);
  });

  it('되풀이했거나 끝내 풀지 못한 실패만 준다. 내가 멈춘 것은 실패가 아니다', () => {
    fail(1, 'one');
    fail(2, 'twice');
    fail(3, 'twice');
    tool(4, 'Bash', 'ok');
    fail(5, 'stopped', { is_interrupt: true });
    fail(6, 'last');
    expect(steps()).toEqual([{ kind: 'failed', text: 'twice', count: 2 }, { kind: 'run', text: 'ok' }, { kind: 'failed', text: 'last', count: 1 }]);
  });

  it('다음 부탁의 일은 섞이지 않는다', () => {
    tool(1, 'Edit', '/p/a.ts');
    tool(9, 'Edit', '/p/b.ts');
    answer(9, '둘째 답.');
    expect(getAskSteps(db, 's', { from: 0, to: 9 })).toEqual({ steps: [{ kind: 'edit', name: 'a.ts' }], more: 0, answer: null });
  });
});

it('대화 길이는 여덟 칸까지이고 마지막 칸이 지금이다', () => {
  const send = (i: number): void => {
    db.query(`INSERT INTO proxy_requests (id, timestamp, method, path, session_id, turn_id, tools_count, messages_count, tokens_input)
      VALUES (?, ?, 'POST', '/v1/messages', 's', ?, 9, 9, ?)`).run(`p${i}`, i, `t${i}`, i * 100);
  };
  [1, 2, 3].forEach(send);
  expect(getTalkLengthBars(db, 's')).toEqual([100, 200, 300]);
  for (let i = 4; i <= 20; i++) send(i);
  const bars = getTalkLengthBars(db, 's');
  expect([bars.length, bars.at(-1)]).toEqual([8, 2000]);
});
