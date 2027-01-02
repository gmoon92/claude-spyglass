/** GET /api/talks/turn, /api/talks/step — 차례 하나가 내 말에서 답까지 이어지고, 쓴 양이 한살이의 칸과 같으며, 키가 든 글은 가려 나온다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createEvent, createRequest, createSession, runMigrations } from '@spyglass/storage';
import { HIDDEN, type TalkShape, type TalkStepBody, type TalkTurn } from '@spyglass/types';
import { apiRouter } from '../api';

const T = 1_000_000_000_000;
const KEY = 'sk-ant-made-up-0123456789abcdef';
let db: Database;
let n = 0;

const add = (turn_id: string, at: number, p: object): void => {
  createRequest(db, { id: `r${n++}`, session_id: 's', turn_id, timestamp: T + at, type: 'prompt', ...p } as Parameters<typeof createRequest>[1]);
};
const tool = (turn: string, at: number, name: string, tool_detail: string | null, tool_input: object, p: object = {}): void => add(turn, at, {
  type: 'tool_call', event_type: 'tool', tool_name: name, tool_detail, duration_ms: 20, payload: JSON.stringify({ tool_name: name, tool_input }),
  api_request_id: `m${n}`, model: 'fake-model', tokens_input: 1000, tokens_output: 0, tokens_total: 1000, ...p,
});
const fail = (at: number, payload: object, session_id = 's'): void => {
  createEvent(db, { event_id: `e${n++}`, event_type: 'PostToolUseFailure', session_id, timestamp: T + at, payload: JSON.stringify(payload) } as Parameters<typeof createEvent>[1]);
};
const call = async <T>(path: string): Promise<{ status: number; data: T }> => {
  const res = (await apiRouter(new Request(`http://x/api/${path}`), db))!;
  return { status: res.status, data: (await res.json() as { data: T }).data };
};
const turn = async (id: string): Promise<TalkTurn> => (await call<TalkTurn>(`talks/turn?id=s&turn=${id}`)).data;

beforeAll(() => {
  db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 's', project_name: '가나', started_at: T });
  const long = `표를 고쳐 줘. 키는 ${KEY} 야.\n${'가'.repeat(3000)}`;
  add('t1', 0, { prompt_origin: 'human', preview: long.slice(0, 2000), payload: JSON.stringify({ prompt: `<system-reminder>\n딸려 온 글\n</system-reminder>\n${long}` }) });
  tool('t1', 10, 'Read', '/p/표.csv', { file_path: '/p/표.csv' });
  fail(20, { tool_name: 'Bash', tool_input: { command: `curl -H "Authorization: Bearer ${KEY}" x`, description: '표 올리기' }, error: `거절됨 ${KEY}`, duration_ms: 7 });
  fail(25, { tool_name: 'Bash', tool_input: { command: 'sleep 9' }, error: '멈춤', is_interrupt: true });
  tool('t1', 30, 'Bash', 'cd /p && make', { command: 'cd /p && make' });
  tool('t1', 35, 'Edit', '/p/속.ts', {}, { agent_id: 'ag' });
  add('t1', 40, { type: 'response', event_type: 'assistant_response', preview: '고쳤', payload: JSON.stringify({ text: '고쳤습니다.\n둘째 줄' }) });
  add('t2', 100, { prompt_origin: 'auto', preview: '<task-notification>끝</task-notification>' });
});
afterAll(() => db.close());

it('내 말과 답은 전문이고, 한 일은 막힌 것까지 차례대로다. 에이전트가 한 일과 내가 멈춘 것은 세우지 않는다', async () => {
  const t = await turn('t1');
  expect(t.asks[0]?.text?.startsWith(`표를 고쳐 줘. 키는 ${HIDDEN} 야.\n가`)).toBe(true);
  expect(t.asks[0]!.text!.length).toBeGreaterThan(3000);
  expect([t.answer, t.midway]).toEqual(['고쳤습니다.\n둘째 줄', null]);
  expect(t.steps.map((s) => [s.kind, s.name, s.ms, s.error])).toEqual([
    ['read', '표.csv', 20, null], ['run', '표 올리기', 7, `거절됨 ${HIDDEN}`], ['run', 'make', 20, null],
  ]);
  expect(t).toMatchObject({ index: 1, turns: 2, prev: null, next: 't2', origin: 'human', model: 'fake-model', calls: 3, more: 0, ms: 55 });
  expect(JSON.stringify(t)).not.toContain(KEY);
});

it('쓴 양과 찬 정도가 한살이의 칸과 같다', async () => {
  const { data } = await call<TalkShape>('picture/talk?id=s');
  for (const c of data.cells) expect(await turn(c.turnId)).toMatchObject({ at: c.at, weight: c.weight, model: c.model, peak: c.peak, window_max: c.window_max, window_why: c.window_why });
});

it('막힌 것에는 풀이의 열쇠와 「또」의 번호가 붙는다. 없는 파일은 늘 나는 것이라 번호가 없고, 모르는 한두 글자에는 아무것도 없다', async () => {
  createSession(db, { id: 'w', project_name: '가나', started_at: T });
  createRequest(db, { id: 'w1', session_id: 'w', turn_id: 'w1', timestamp: T, type: 'prompt', prompt_origin: 'human', preview: '고쳐 줘' } as Parameters<typeof createRequest>[1]);
  const errors: Array<[string, string]> = [
    ['Edit', 'File has not been read yet. Read it first before writing to it.'],
    ['Bash', 'Exit code 1\nerror: the made-up oven is cold'],
    ['Read', 'File does not exist. Note: made-up'],
    ['Bash', 'no'],
  ];
  errors.forEach(([tool_name, error], i) => fail(10 + i, { tool_name, tool_input: {}, error }, 'w'));
  const { steps } = (await call<TalkTurn>('talks/turn?id=w&turn=w1')).data;
  expect(steps.map((s) => s.wall)).toEqual([
    { explain: 'edit-before-read', again: 'w.edit-before-read' }, { explain: null, again: expect.stringMatching(/^w\../) }, undefined, undefined,
  ]);
});

it('한 일 하나에 넣은 것과 받은 것을 준다. 막힌 것도 같고, 되돌려 준 글은 빼며, 키는 가린다', async () => {
  const step = (id: string, at: number, talk = 's') => call<TalkStepBody>(`talks/step?id=${talk}&step=${id}&at=${T + at}`);
  const { steps } = await turn('t1');
  const failed = (await step(steps[1]!.id, 20)).data;
  expect(failed.given.map((p) => p.name)).toEqual(['command', 'description']);
  expect(failed.got).toEqual([{ name: null, text: `거절됨 ${HIDDEN}`, more: 0 }]);
  expect(JSON.stringify(failed)).not.toContain(KEY);

  createSession(db, { id: 'b', project_name: '가나', started_at: T });
  const tools: Array<[string, object, unknown]> = [
    ['b-edit', { file_path: '/p/a.ts', new_string: '고친 글' }, { newString: '고친 글', file: { content: `토큰은 ${KEY}\n둘째 줄`, base64: 'AAAA' }, ok: false }],
    ['b-long', { file_path: '/p/b.ts' }, '가'.repeat(10_005)],
    ['b-mcp', {}, [{ type: 'text', text: '하나' }, { type: 'text', text: '둘' }]],
    ['b-rows', {}, [{ note: `password="${KEY}"` }]],
  ];
  for (const [id, tool_input, tool_response] of tools) tool('b1', 10, 'Edit', null, {}, { id, session_id: 'b', payload: JSON.stringify({ tool_input, tool_response }) });
  const got = async (id: string) => (await step(id, 10, 'b')).data.got;
  expect(await got('b-edit')).toEqual([{ name: 'file.content', text: `토큰은 ${HIDDEN}\n둘째 줄`, more: 0 }]);
  expect((await got('b-long')).map((p) => [p.text.length, p.more])).toEqual([[10_000, 5]]);
  expect((await got('b-mcp'))[0]!.text).toBe('하나\n\n둘');
  expect(JSON.parse((await got('b-rows'))[0]!.text)).toHaveLength(1);
  expect(JSON.stringify(await got('b-rows'))).not.toContain(KEY);
  // 다른 대화의 단계, 모르는 단계, 빠진 값
  expect([(await step('b-edit', 10)).status, (await step('no', 10)).status, (await call('talks/step?id=s&step=x')).status]).toEqual([404, 404, 400]);
});

it('마지막 말 뒤에 한 일이 더 있으면 답이 아니라 도중의 말이다. 키는 가린다', async () => {
  createSession(db, { id: 'm', project_name: '가나', started_at: T });
  add('m1', 0, { id: 'm-ask', session_id: 'm', prompt_origin: 'human', preview: '올려 줘' });
  add('m1', 10, { id: 'm-said', session_id: 'm', type: 'response', event_type: 'assistant_response', preview: `올리는 일만 남았습니다 ${KEY}` });
  tool('m1', 20, 'Bash', 'make', { command: 'make' }, { id: 'm-run', session_id: 'm' });
  const { answer, midway, steps } = (await call<TalkTurn>('talks/turn?id=m&turn=m1')).data;
  expect([answer, midway, steps.length]).toEqual([null, { at: T + 10, text: `올리는 일만 남았습니다 ${HIDDEN}` }, 1]);
});

it('저절로 이어진 차례는 내 말도 답도 없다. 모르는 차례는 404, turn 이 없으면 400 이다', async () => {
  expect(await turn('t2')).toMatchObject({ origin: 'auto', asks: [], answer: null, steps: [], prev: 't1', next: null, ms: null });
  expect([(await call('talks/turn?id=s&turn=no')).status, (await call('talks/turn?id=s')).status]).toEqual([404, 400]);
});
