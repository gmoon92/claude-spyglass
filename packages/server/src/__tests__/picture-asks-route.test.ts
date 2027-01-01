/** GET /api/picture/asks·ask — 방울을 더하면 쓴 양이고, 큰 부탁으로 절반을 못 담으면 대화로 묶으며, 편 부탁만 까닭을 읽는다. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createRequest, createSession, runMigrations } from '@spyglass/storage';
import type { AskWhy, DayAsks } from '@spyglass/types';
import { apiRouter } from '../api';

const BASE = 1_000_000_000_000;
const HOUR = 3_600_000;
let db: Database;
let n = 0;

const session = (id: string, project: string, worker = false) => {
  createSession(db, { id, project_name: project, started_at: BASE });
  if (worker) db.run("UPDATE sessions SET hub_role = 'worker' WHERE id = ?", [id]);
};
const prompt = (id: string, s: string, at: number, text: string, origin: 'human' | 'auto' = 'human') => createRequest(db, {
  id, session_id: s, timestamp: at, type: 'prompt', event_type: 'prompt', turn_id: `${id}-turn`, preview: text, prompt_origin: origin,
} as Parameters<typeof createRequest>[1]);
const call = (s: string, at: number, input: number, { model = 'claude-opus-5-6', read = 0, tool = 'Bash' } = {}) => {
  const id = `c${n++}`;
  createRequest(db, {
    id, session_id: s, timestamp: at, type: 'tool_call', event_type: 'tool', tool_name: tool, api_request_id: `msg-${id}`, model,
    tokens_input: input, tokens_output: 0, cache_read_tokens: read, tokens_total: input,
  });
};
const get = async <T>(path: string) => {
  const res = (await apiRouter(new Request(`http://x/api/picture/${path}`), db))!;
  return { status: res.status, data: (await res.json() as { data: T }).data };
};
const asks = async (query = '') => (await get<DayAsks>(`asks?from=${BASE}&to=${BASE + HOUR}${query}`)).data;

beforeAll(() => {
  db = new Database(':memory:');
  runMigrations(db);
  session('a', '가나');
  session('w', '다라', true);
  prompt('old', 'a', BASE - 2000, '어제부터 하던 일');
  call('a', BASE + 10, 50); // 앞선 부탁이 기간보다 먼저다
  prompt('p1', 'a', BASE + 100, '가짜 보고서 만들기');
  call('a', BASE + 110, 300, { read: 1000 });
  call('a', BASE + 120, 100, { model: 'claude-haiku-5-5', tool: 'Read' });
  call('a', BASE + 130, 100);
  call('w', BASE + 150, 30); // 앞선 부탁이 없다
  prompt('pw', 'w', BASE + 200, '<task-notification>끝남</task-notification>', 'auto');
  call('w', BASE + 210, 200);
  // 작은 부탁이 많은 날 — 하루 뒤, 대화 셋에 부탁 300개씩.
  db.transaction(() => {
    for (const s of ['x', 'y', 'z']) {
      session(s, '마바');
      for (let i = 0; i < 300; i++) {
        prompt(`${s}${i}`, s, BASE + 24 * HOUR + i * 10, '가짜 부탁');
        call(s, BASE + 24 * HOUR + i * 10 + 1, s === 'x' ? 20 : 10);
      }
    }
  })();
});
afterAll(() => db.close());

describe('GET /api/picture/asks', () => {
  it('많이 쓴 것부터, 기간보다 먼저 한 부탁에도 붙이고, 부탁에 못 붙은 것은 나머지에 든다', async () => {
    const data = await asks();
    expect(data).toMatchObject({
      by: 'ask', weight: 880, mine: { count: 2, weight: 650 }, workers: { count: 1, weight: 200 }, unattached: 30, rest: { count: 0, weight: 30 },
    });
    expect(data.rows.map((r) => [r.requestId, r.weight, r.calls, r.worker, r.ask])).toEqual([
      ['p1', 600, 3, false, '가짜 보고서 만들기'], ['pw', 200, 1, true, null], ['old', 50, 1, false, '어제부터 하던 일'],
    ]);
    expect(data.rows[0]).toMatchObject({ model: 'claude-opus-5-6', rereadShare: 100 / 600, project: '가나', name: '어제부터 하던 일', alias_no: 1, project_alias_no: 1 });
  });

  it('모델과 프로젝트마다의 몫을 더하면 쓴 양이고, 토큰은 무게를 달기 전의 수다', async () => {
    const { whole } = await asks();
    expect(whole).toEqual({
      tokens: { input: 780, cache_write: 0, cache_read: 1000, output: 0 },
      models: [{ name: 'claude-opus-5-6', weight: 780 }, { name: 'claude-haiku-5-5', weight: 100 }],
      projects: [{ name: '가나', alias_no: 1, weight: 650 }, { name: '다라', alias_no: 2, weight: 230 }],
    });
    expect((await asks('&talk=w')).whole!.projects).toEqual([{ name: '다라', alias_no: 2, weight: 230 }]);
    expect((await asks('&who=mine')).whole).toBeNull();
  });

  it('누구의 것, 프로젝트, 대화로 좁히면 쓴 양도 그쪽만이다', async () => {
    expect(await asks('&who=mine')).toMatchObject({ weight: 650, workers: { count: 0, weight: 0 }, unattached: 0, rest: { count: 0, weight: 0 } });
    expect(await asks('&who=workers')).toMatchObject({ weight: 200, mine: { count: 0, weight: 0 }, rows: [{ requestId: 'pw' }] });
    expect(await asks('&talk=w')).toMatchObject({ weight: 230, unattached: 30 });
    expect((await asks('&project=' + encodeURIComponent('가나'))).weight).toBe(650);
  });

  it('큰 200개로 절반을 못 담으면 대화로 묶고, 그 대화를 고르면 부탁으로 갈라진다', async () => {
    const range = `asks?from=${BASE + 24 * HOUR}&to=${BASE + 25 * HOUR}`;
    const { data } = await get<DayAsks>(range);
    expect(data).toMatchObject({ by: 'talk', weight: 12_000, mine: { count: 900 }, rest: { count: 0, weight: 0 } });
    expect(data.rows.map((r) => [r.sessionId, r.weight, r.calls, r.requestId, r.turnId, r.ask])).toEqual([
      ['x', 6000, 300, null, null, null], ['y', 3000, 300, null, null, null], ['z', 3000, 300, null, null, null],
    ]);
    const talk = (await get<DayAsks>(`${range}&talk=y`)).data;
    expect(talk).toMatchObject({ by: 'ask', weight: 3000, rest: { count: 100, weight: 1000 } });
    expect(talk.rows).toHaveLength(200);
  });

  it('기간이나 누구가 틀리면 400 이다', async () => {
    for (const q of ['asks', 'asks?from=x', `asks?from=${BASE}&who=you`]) expect((await get(q)).status).toBe(400);
  });
});

describe('GET /api/picture/ask', () => {
  it('시작할 때의 토큰과 많이 쓴 도구를 그 부탁의 것만 준다', async () => {
    expect((await get<AskWhy>('ask?id=p1')).data).toEqual({ start_tokens: 1300, did: [{ tool: 'Bash', count: 2 }, { tool: 'Read', count: 1 }] });
  });

  it('모르는 부탁은 404 다', async () => expect((await get('ask?id=none')).status).toBe(404));
});
