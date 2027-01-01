/**
 * 훅·도구별 시간과 토큰(L24)의 읽기 — 빠진 기록이 있는 훅에 횟수를 말하지 않는가, 불러오지 않은 도구를 세지 않는가.
 */
import { beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { hookLabel } from '../queries/hook-tools/hook-label';
import { putHookRuns, type HookDayRow } from '../queries/hook-tools/hook-runs';
import { getHookTools } from '../queries/hook-tools/read';
import { countTalkTools } from '../queries/hook-tools/talk-tools';
import { deleteOldData } from '../queries/session/retention';
import { localDay } from '../queries/find';
import { createProxyRequest } from '../queries/proxy';
import { storeProxyPayloadChunks } from '../queries/proxy-payload';
import { createEvent } from '../queries/event';
import { createRequest } from '../queries/request';
import { createSession } from '../queries/session';
import { splitConversation } from '../artifacts';

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse('2026-12-20T03:00:00.000Z');
let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});

const put = (hooks: Array<Partial<HookDayRow>>, sessionId = 'talk-a', waits = new Map<string, number>()): void => putHookRuns(db, {
  path: `/w/${sessionId}.jsonl`, sessionId, offset: 1, state: '{}', waits,
  hooks: hooks.map((h) => ({ event: 'PreToolUse', tool: 'Bash', command: 'check.sh', day: localDay(NOW), runs: 0, late: 0, due: 0, ms: [], saved: 0, slow: [], ...h })),
}, NOW);
const ran = (n: number, ms = 100): Pick<HookDayRow, 'runs' | 'ms'> => ({ runs: n, ms: Array.from({ length: n }, () => ms) });

describe('빠짐없이 기록된 훅', () => {
  it('횟수, 중앙값, 가장 큰 값을 준다', () => {
    put([{ ...ran(39), ms: [...ran(38).ms, 9_000], due: 39, saved: 70, slow: [[NOW, 9_000, 0]] }]);
    const a = getHookTools(db, NOW);
    expect(a.hooks[0]).toMatchObject({ event: 'PreToolUse', tools: ['Bash'], late: 0, times: { runs: 39, median: 100, p95: 100, top: 9_000, total: 12_800, without: 70 } });
    expect(a.top).toBe(9_000);
    expect(a.hooks[0]!.times!.dots.at(-1)).toBe(9_000);
  });

  it('조용히 끝난 실행이 섞였으면 시간 초과만 준다', () => {
    put([{ ...ran(30), late: 3, due: 60, slow: [[NOW, 10_000, 1], [NOW - 1, 400, 0]] }]);
    const [row] = getHookTools(db, NOW).hooks;
    expect(row).toMatchObject({ late: 3, times: null });
    expect(row!.slow.map((s) => s.ms)).toEqual([10_000]);
  });

  it('시간을 넘긴 적도 없으면 줄이 없다', () => {
    put([{ ...ran(30), due: 60 }]);
    expect(getHookTools(db, NOW).hooks).toEqual([]);
  });

  it('도구를 한 번 쓴 대화에서 한 번씩 시간을 넘긴 것은 빠짐없는 기록이 아니다', () => {
    for (let i = 0; i < 30; i++) put([{ runs: 1, late: 1, due: 1, ms: [10_000] }], `talk-${i}`);
    expect(getHookTools(db, NOW).hooks[0]).toMatchObject({ late: 30, times: null });
  });

  it('여러 도구에 붙은 훅은 한 줄이다. 드물게 쓴 도구가 있어도 되고, 기록이 모자란 도구가 있으면 안 된다', () => {
    put([{ ...ran(40), due: 40 }, { ...ran(2), tool: 'Read', due: 2 }]);
    expect(getHookTools(db, NOW).hooks).toMatchObject([{ tools: ['Bash', 'Read'], times: { runs: 42 } }]);
    put([{ ...ran(1_000), due: 1_000 }, { ...ran(5), tool: 'Edit', late: 1, due: 40 }]);
    expect(getHookTools(db, NOW).hooks).toMatchObject([{ times: null, late: 1 }]);
  });
});

it('기다린 시간은 30일만 더하고, 원본을 지울 때 함께 지운다', () => {
  put([{ ...ran(40), due: 40 }], 'talk-a', new Map([[localDay(NOW), 4_000], [localDay(NOW - 40 * DAY), 9_000]]));
  expect(getHookTools(db, NOW).waited).toBe(4_000);
  deleteOldData(db, NOW + 2 * DAY);
  expect(getHookTools(db, NOW)).toMatchObject({ waited: 0, hooks: [] });
  expect((db.query('SELECT COUNT(*) AS n FROM hook_files').get() as { n: number }).n).toBe(1);
});

describe('도구 설명', () => {
  const tool = (name: string, size: number, more: object = {}) => ({ name, description: 'd'.repeat(size), input_schema: {}, ...more });
  const send = (sessionId: string, tools: object[], messages: object[] = []): void => {
    const body = { model: 'claude-sample', system: 's', messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'ok' }, ...messages], tools };
    const id = `p-${sessionId}`;
    createProxyRequest(db, { id, timestamp: NOW - 1_000, method: 'POST', path: '/v1/messages', session_id: sessionId, tools_count: tools.length, messages_count: body.messages.length });
    storeProxyPayloadChunks(db, id, splitConversation(JSON.stringify(body))!.chunks, NOW - 1_000);
  };
  const drain = (): void => { while (!countTalkTools(db, NOW)); };
  const used = (toolName: string): void => {
    createSession(db, { id: 'talk-a', project_name: 'sample', started_at: NOW - DAY });
    createRequest(db, { id: 'r1', session_id: 'talk-a', timestamp: NOW - 500, type: 'tool_call', tool_name: toolName, turn_id: 'turn-1', event_type: 'tool' });
  };

  it('미뤄 둔 도구는 불러온 것만 센다', () => {
    const later = (name: string) => tool(name, 400, { defer_loading: true });
    send('talk-a', [tool('Read', 400), later('mcp__maps__find'), later('mcp__mail__send')],
      [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'tool_reference', tool_name: 'mcp__maps__find' }] }] }]);
    drain();
    expect(getHookTools(db, NOW).servers.map((s) => s.name).sort()).toEqual(['maps', null].sort());
  });

  it('쓰지 않은 서버가 먼저이고, 몫을 모두 더하면 합계다', () => {
    used('Read');
    send('talk-a', [tool('Read', 2_000), tool('mcp__maps__find', 300)]);
    send('talk-b', [tool('Read', 2_000)]);
    drain();
    const a = getHookTools(db, NOW);
    expect(a.servers.map((s) => [s.name, s.uses])).toEqual([['maps', 0], [null, 1]]);
    expect(a.talks).toBe(2);
    expect(a.servers.reduce((sum, s) => sum + s.tokens!, 0)).toBe(a.tokens!);
    expect(a.unused).toBe(a.servers[0]!.tokens!);
    // 대화 둘 가운데 하나에만 실렸다.
    expect(a.servers[0]!.tokens! * 2).toBeCloseTo(a.servers[0]!.tools[0]!.tokens!, -1);
    expect(a.servers[1]!.tools[0]!.last).toMatchObject({ sessionId: 'talk-a', turnId: 'turn-1' });
  });

  it('불렀지만 실패한 것도 쓴 것이다', () => {
    createSession(db, { id: 'talk-a', project_name: 'sample', started_at: NOW - DAY });
    createEvent(db, { event_id: 'e1', event_type: 'PostToolUseFailure', session_id: 'talk-a', timestamp: NOW - 500, payload: JSON.stringify({ tool_name: 'mcp__maps__find', error: 'refused' }) });
    send('talk-a', [tool('mcp__maps__find', 300)]);
    drain();
    expect(getHookTools(db, NOW)).toMatchObject({ unused: 0, servers: [{ name: 'maps', uses: 1, tools: [{ uses: 1, last: null }] }] });
  });

  it('토큰은 글자가 아니라 낱말과 기호의 수로 어림한다. 글자 수가 비슷해도 기호가 많은 도구가 크다', () => {
    const symbols = { name: 'mcp__maps__find', input_schema: { a: [{ b: 1 }, { c: 2 }] } };
    const prose = { name: 'Read', description: 'Reads the whole document before answering' };
    send('talk-a', [symbols, prose]);
    drain();
    const tools = getHookTools(db, NOW).servers.flatMap((s) => s.tools);
    // {"name":"mcp__maps__find","input_schema":{"a":[{"b":1},{"c":2}]}}: 낱말 9, 숫자 2, 기호 29(밑줄은 세지 않는다)
    // {"name":"Read","description":"Reads the whole document before answering"}: 낱말 9, 기호 13
    expect(Object.fromEntries(tools.map((t) => [t.name, t.tokens]))).toEqual({ find: Math.round(40 * 1.26), Read: Math.round(22 * 1.26) });
  });

  it('영어가 아닌 설명은 글자 수로만 주고 합계에서 뺀다', () => {
    send('talk-a', [{ name: 'mcp__notes__add', description: '메모를 더한다'.repeat(40), input_schema: {} }]);
    drain();
    const a = getHookTools(db, NOW);
    expect(a.tokens).toBe(0);
    expect(a.servers[0]).toMatchObject({ tokens: null, tools: [{ name: 'add', tokens: null }] });
    expect(a.servers[0]!.left_out).toBe(a.servers[0]!.tools[0]!.chars);
  });

  it('본 대화가 없으면 0 이 아니라 모름이다', () => {
    expect(getHookTools(db, NOW)).toMatchObject({ tokens: null, talks: 0, servers: [] });
  });
});

it.each([
  ['npm test -- --changed', 'npm test -- --changed'],
  ['bash "$CLAUDE_PROJECT_DIR"/.claude/hooks/check-secrets.sh', 'check-secrets.sh'],
  ['MODE=fast python3 /w/hooks/session-notes.py --all', 'session-notes.py --all'],
  ['node -e "run()"', 'node -e run()'],
  ['/opt/tools/bin/eslint --fix', 'eslint --fix'],
])('줄에 적을 이름 — %s', (command, label) => {
  expect(hookLabel(command)).toBe(label);
});
