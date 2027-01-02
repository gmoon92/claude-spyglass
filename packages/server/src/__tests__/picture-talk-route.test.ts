/** GET /api/picture/talk·talk-mini — 칸을 더하면 대화의 쓴 양이고, 쉰 곳은 늘 칸의 앞이며, 많아야 160칸(작은 그림은 24칸)이다. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { backfillFindTexts, createEvent, createRequest, createSession, drainRecountQueue, RECOUNT_KINDS, runMigrations } from '@spyglass/storage';
import type { TalkMinis, TalkShape } from '@spyglass/types';
import { apiRouter } from '../api';

const BASE = 1_000_000_000_000;
const MIN = 60_000;
let db: Database;
let n = 0;

const prompt = (s: string, turn: string, at: number, origin: 'human' | 'auto' = 'human') => createRequest(db, {
  id: `p${n++}`, session_id: s, timestamp: at, type: 'prompt', event_type: 'prompt', turn_id: turn, preview: '가짜 부탁', prompt_origin: origin,
} as Parameters<typeof createRequest>[1]);
const tool = (s: string, turn: string, at: number, input: number, { name = 'Bash', ms = 0, agent = null as string | null, model = 'fake-model' } = {}) => {
  const id = `c${n++}`;
  createRequest(db, {
    id, session_id: s, timestamp: at, type: 'tool_call', event_type: 'tool', tool_name: name, turn_id: turn, api_request_id: `msg-${id}`, model,
    tokens_input: input, tokens_output: 0, tokens_total: input, duration_ms: ms, agent_id: agent,
  } as Parameters<typeof createRequest>[1]);
};
const event = (s: string, type: string, at: number, payload: object, source: string | null = null) => createEvent(db, {
  event_id: `e${n++}`, event_type: type, session_id: s, timestamp: at, source, payload: JSON.stringify(payload),
} as Parameters<typeof createEvent>[1]);
const read = async <T>(path: string) => {
  const res = (await apiRouter(new Request(`http://x/api/picture/${path}`), db))!;
  return { status: res.status, data: (await res.json() as { data: T }).data };
};
const get = (id: string) => read<TalkShape>(`talk?id=${id}`);

beforeAll(() => {
  db = new Database(':memory:');
  runMigrations(db);
  for (const id of ['a', 'long', 'small', 'empty']) createSession(db, { id, project_name: '가나', started_at: BASE });

  prompt('a', 't1', BASE);
  tool('a', 't1', BASE + 1000, 50_000, { name: 'Edit' });
  tool('a', 't1', BASE + 2000, 190_000, { agent: 'ag' }); // 에이전트의 것은 쓴 양에만 든다
  event('a', 'PostToolUseFailure', BASE + 3000, { tool_name: 'Bash' });
  event('a', 'PostToolUseFailure', BASE + 3500, { tool_name: 'Bash', is_interrupt: true }); // 내가 멈춘 것
  tool('a', 't1', BASE + 4000, 60_000, { ms: 40 * MIN }); // 오래 도는 것은 쉰 것이 아니다
  prompt('a', 't2', BASE + 41 * MIN, 'auto');
  event('a', 'PreCompact', BASE + 41 * MIN + 10, { trigger: 'manual' });
  event('a', 'SessionStart', BASE + 41 * MIN + 20, {}, 'compact');
  tool('a', 't2', BASE + 42 * MIN, 20_000);
  prompt('a', 't3', BASE + 142 * MIN);

  createSession(db, { id: 'asked', project_name: '가나', started_at: BASE });
  prompt('asked', 'q1', BASE + 5000);

  db.transaction(() => {
    for (let i = 0; i < 1200; i++) {
      // 마지막 셋은 저마다 쉰 뒤에 한다.
      const at = BASE + i * 1000 + Math.max(0, i - 1196) * 45 * MIN;
      prompt('long', `l${i}`, at, i % 3 === 0 ? 'human' : 'auto');
      tool('long', `l${i}`, at + 1, 100);
    }
  })();

  prompt('small', 's1', BASE, 'auto');
  tool('small', 's1', BASE + 100, 1000);
  prompt('small', 's2', BASE + 1000);
  tool('small', 's2', BASE + 1100, 2000, { name: 'Read', ms: 300 });
  tool('small', 's2', BASE + 1500, 2500, { name: 'Read', ms: 500 });
});
afterAll(() => db.close());

describe('GET /api/picture/talk', () => {
  it('차례마다 쓴 양, 찬 정도, 도구, 막힘, 압축, 쉰 시간을 준다', async () => {
    const { data } = await get('a');
    expect(data.cells.map((c) => [c.turnId, c.turns, c.human, c.weight, c.peak, c.tools, c.edits, c.failed, c.compacted, c.rest_before_min])).toEqual([
      ['t1', 1, 1, 300_000, 60_000, { Edit: 1, Bash: 2 }, 1, 1, 0, 0],
      ['t2', 1, 0, 20_000, 20_000, { Bash: 1 }, 0, 0, 1, 0],
      ['t3', 1, 1, 0, null, {}, 0, 0, 0, 100],
    ]);
    expect(data.cells.map((c) => [c.model, c.window_max, c.window_why])).toEqual([['fake-model', 200_000, 'unknown'], ['fake-model', 200_000, 'unknown'], [null, null, null]]);
    expect(data.compactions).toEqual([{ at: BASE + 41 * MIN + 10, trigger: 'manual', pre_tokens: 60_000, post_tokens: 20_000 }]);
    expect(data).toMatchObject({ talkId: 'a', live: false, one: null, typical: null, scale: { max: 300_000, ticks: [100_000, 200_000] }, marks: [] });
  });

  it('차례가 많으면 160칸으로 묶고, 쉰 곳은 칸의 앞에 온다. 내가 친 말은 찾기 표를 채우기 전후가 같다', async () => {
    const { data } = await get('long');
    expect(data.cells).toHaveLength(160);
    expect([data.tail.length, data.tail[0], data.tail.at(-1)]).toEqual([50, 'l1150', 'l1199']);
    const sum = (key: 'turns' | 'human' | 'weight') => data.cells.reduce((a, c) => a + c[key], 0);
    expect([sum('turns'), sum('human'), sum('weight')]).toEqual([1200, 400, 120_000]);
    expect(data.cells.filter((c) => c.rest_before_min > 0).map((c) => [c.turnId, c.rest_before_min])).toEqual([['l1197', 45], ['l1198', 45], ['l1199', 45]]);
    db.run("DELETE FROM recount_queue WHERE kind = 'find'");
    db.run("DELETE FROM metadata WHERE key = 'find_texts_covered_from'");
    while (!backfillFindTexts(db, 2000));
    expect(db.query("SELECT COUNT(*) AS n FROM find_texts WHERE kind = 'mine' AND session_id = 'long'").get()).toEqual({ n: 400 });
    expect((await get('long')).data.cells).toEqual(data.cells);
  });

  it('20% 넘게 찬 적이 없으면 가장 많이 쓴 차례를 준다', async () => {
    expect((await get('small')).data.one).toEqual({
      turnId: 's2', turn_index: 2, started_at: BASE + 1000, origin: 'human', weight: 4500, context_tokens: 2500, window_max: 200_000, window_why: 'unknown', tools: ['Read', 'Read'], duration_ms: 1000,
    });
  });

  it('차례가 없는 대화는 비어 있고, 모르는 대화는 404 다', async () => {
    expect((await get('empty')).data).toMatchObject({ cells: [], one: null, scale: null, compactions: [] });
    expect((await get('none')).status).toBe(404);
  });
});

describe('GET /api/picture/talk-mini', () => {
  it('쓴 양의 기록이 없는 대화도 마지막으로 오간 때의 빈 칸 하나를 준다', async () => {
    expect((await read<TalkMinis>('talk-mini?ids=asked')).data.talks.asked).toEqual({ scale: null, cells: [{ at: BASE + 5000, calls: 0, weight: 0 }], tools: {}, edits: 0, failed: 0 });
  });

  it('부른 때마다 한 칸이고 24번을 넘으면 묶는다. 도구는 합계를 세기 전후가 같다', async () => {
    const { data: { talks } } = await read<TalkMinis>('talk-mini?ids=a,long,small,empty,none');
    expect(Object.keys(talks).sort()).toEqual(['a', 'empty', 'long', 'small']);
    expect(talks.a).toEqual({
      scale: { max: 190_000, ticks: [60_000, 100_000] },
      cells: [
        { at: BASE + 1000, calls: 1, weight: 50_000 }, { at: BASE + 2000, calls: 1, weight: 190_000 },
        { at: BASE + 4000, calls: 1, weight: 60_000 }, { at: BASE + 42 * MIN, calls: 1, weight: 20_000 },
      ],
      tools: { Edit: 1, Bash: 3 }, edits: 1, failed: 1,
    });
    expect(talks.long!.cells).toHaveLength(24);
    expect(talks.long!.cells.every((c) => c.calls === 50 && c.weight === 5000)).toBe(true);
    expect(talks.empty).toEqual({ scale: null, cells: [], tools: {}, edits: 0, failed: 0 });
    while (drainRecountQueue(db, RECOUNT_KINDS) > 0);
    expect(db.query('SELECT SUM(runs) AS runs, SUM(failures) AS failures FROM tool_runs_by_hour').get()).toEqual({ runs: 1207, failures: 1 });
    expect((await read<TalkMinis>('talk-mini?ids=a,long,small,empty,none')).data.talks).toEqual(talks);
  });

  it('고른 대화가 없거나 100개를 넘으면 400 이다', async () => {
    for (const ids of ['', Array.from({ length: 101 }, (_, i) => `t${i}`).join()]) expect((await read(`talk-mini?ids=${ids}`)).status).toBe(400);
  });
});
