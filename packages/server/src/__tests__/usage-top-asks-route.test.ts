/** GET /api/usage/top-asks — 기간에 쓴 양을 부탁에 붙여 많이 쓴 것부터 준다. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TopAsksResponse } from '@spyglass/types';
import { createRequest, createSession, settleUsage, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const BASE = 1_000_000_000_000;
const dir = mkdtempSync(join(tmpdir(), 'top-asks-'));
let db: SpyglassDatabase;

/** 훅 도구 행 하나 = API 호출 하나(api_request_id 로 구분). */
function call(id: string, session: string, at: number, t: { input?: number; output?: number; write?: number; read?: number }): void {
  createRequest(db.instance, {
    id, session_id: session, timestamp: at, type: 'tool_call', event_type: 'tool', api_request_id: `msg-${id}`, tokens_input: t.input ?? 0, tokens_output: t.output ?? 0,
    cache_creation_tokens: t.write ?? 0, cache_read_tokens: t.read ?? 0, tokens_total: 1, duration_ms: 1,
  });
}
function prompt(id: string, session: string, at: number, preview: string, origin: 'human' | 'auto' = 'human'): void {
  createRequest(db.instance, {
    id, session_id: session, timestamp: at, type: 'prompt', event_type: 'prompt', turn_id: `${id}-turn`, preview, prompt_origin: origin,
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
  } as Parameters<typeof createRequest>[1]);
}
const route = async (query: string) => apiRouter(new Request(`http://x/api/usage/top-asks${query}`), db.instance);
const get = async (query = ''): Promise<TopAsksResponse> => ((await (await route(query)).json()) as { data: TopAsksResponse }).data;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  createSession(db.instance, { id: 'mine', project_name: 'shop', started_at: BASE });
  createSession(db.instance, { id: 'w', project_name: 'shop', started_at: BASE });
  db.instance.run("UPDATE sessions SET hub_role = 'worker' WHERE id = 'w'");
  call('early', 'mine', BASE + 50, { input: 100 }); // 앞선 부탁이 없다
  prompt('p1', 'mine', BASE + 100, '분기 보고서 만들기');
  call('c1', 'mine', BASE + 110, { input: 100, write: 80, read: 3_000 }); // 100 + 100 + 300
  call('c2', 'mine', BASE + 120, { output: 20, read: 3_000 }); // 100 + 300
  prompt('p2', 'mine', BASE + 200, '표는 달마다 나눠 줘');
  call('c3', 'mine', BASE + 210, { input: 400 });
  prompt('pw', 'w', BASE + 300, '<task-notification>끝남</task-notification>', 'auto');
  call('c4', 'w', BASE + 310, { input: 600 });
});
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

describe('GET /api/usage/top-asks', () => {
  it('부탁마다 몫, 부른 횟수, 다시 읽은 몫을 준다. 부탁에 못 붙은 호출도 합에 든다', async () => {
    const { weight, rows } = await get();
    expect(weight).toBe(2_000);
    expect(rows).toEqual([
      {
        requestId: 'p1', sessionId: 'mine', turnId: 'p1-turn', name: '분기 보고서 만들기', ask: '분기 보고서 만들기', worker: false, at: BASE + 100,
        share: 900 / 2_000, calls: 2, rereadShare: 600 / 900,
      },
      { requestId: 'pw', sessionId: 'w', turnId: 'pw-turn', name: null, ask: null, worker: true, at: BASE + 300, share: 600 / 2_000, calls: 1, rereadShare: 0 },
      {
        requestId: 'p2', sessionId: 'mine', turnId: 'p2-turn', name: '분기 보고서 만들기', ask: '표는 달마다 나눠 줘', worker: false, at: BASE + 200,
        share: 400 / 2_000, calls: 1, rereadShare: 0,
      },
    ]);
  });

  it('기간에 든 호출만 세고, 부탁은 기간보다 앞서도 된다', async () => {
    const { weight, rows } = await get(`?from=${BASE + 120}&to=${BASE + 210}`);
    expect(weight).toBe(800);
    expect(rows.map((r) => [r.requestId, r.calls, r.share])).toEqual([['p2', 1, 0.5], ['p1', 1, 0.5]]);
  });

  it('호출 표에 정리되기 전과 뒤의 답이 같다', async () => {
    const before = await get();
    settleUsage(db.instance);
    expect(await get()).toEqual(before);
  });

  it('줄의 수는 limit 로 줄이고, 쓴 것이 없으면 빈다. 기간이 정수가 아니면 400', async () => {
    expect((await get('?limit=1')).rows.map((r) => r.requestId)).toEqual(['p1']);
    expect(await get(`?from=${BASE + 900}`)).toEqual({ weight: 0, rows: [] });
    expect((await route('?from=어제')).status).toBe(400);
  });
});
