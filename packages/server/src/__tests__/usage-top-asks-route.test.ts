/** GET /api/usage/top-asks — 기간에 쓴 양을 부탁에 붙여 많이 쓴 것부터 준다. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TopAsksResponse } from '@spyglass/types';
import { createEvent, createRequest, createSession, settleUsage, SpyglassDatabase } from '@spyglass/storage';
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
const ALL = `?from=${BASE}`;
const get = async (query = ALL): Promise<TopAsksResponse> => ((await (await route(query)).json()) as { data: TopAsksResponse }).data;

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
    const { weight, rows, mine } = await get();
    expect(weight).toBe(2_000);
    expect(mine).toEqual(rows[0]);
    expect(rows).toEqual([
      {
        requestId: 'p1', sessionId: 'mine', turnId: 'p1-turn', name: '분기 보고서 만들기', ask: '분기 보고서 만들기', worker: false, from: null, at: BASE + 100,
        share: 900 / 2_000, calls: 2, rereadShare: 600 / 900,
      },
      { requestId: 'pw', sessionId: 'w', turnId: 'pw-turn', name: null, ask: null, worker: true, from: null, at: BASE + 300, share: 600 / 2_000, calls: 1, rereadShare: 0 },
      {
        requestId: 'p2', sessionId: 'mine', turnId: 'p2-turn', name: '분기 보고서 만들기', ask: '표는 달마다 나눠 줘', worker: false, from: null, at: BASE + 200,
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
    expect((await get(`${ALL}&limit=1`)).rows.map((r) => r.requestId)).toEqual(['p1']);
    expect(await get(`?from=${BASE + 900}`)).toEqual({ weight: 0, rows: [], mine: null });
    expect((await route('?from=어제')).status).toBe(400);
  });
});

describe('맡긴 일', () => {
  const DAY = BASE + 86_400_000;
  /** 워커가 받은 알림과, 그 뒤에 읽은 메일. */
  const mail = (session: string, at: number, from: string, kind = 'dispatch'): void => {
    prompt(`n-${session}-${at}`, session, at, 'You have 1 orchestration message.', 'auto');
    createEvent(db.instance, {
      event_id: `m-${session}-${at}`, event_type: 'PostToolBatch', session_id: session, timestamp: at + 1,
      payload: JSON.stringify({ tool_calls: [{ tool_name: 'Bash', tool_response: { stdout: `msg_1a ${kind} from ${from}\n  할 일` } }] }),
    });
  };
  const open = (id: string, terminal: string, worker = false): void => {
    createSession(db.instance, { id, project_name: 'shop', started_at: DAY });
    db.instance.run('UPDATE sessions SET orca_terminal = ?, hub_role = ? WHERE id = ?', [terminal, worker ? 'worker' : null, id]);
  };
  const askOf = async (session: string): Promise<[string | null, string | undefined] | undefined> => {
    const row = (await get(`?from=${DAY}&limit=20`)).rows.find((r) => r.sessionId === session);
    return row && [row.ask, row.from?.ask];
  };

  beforeAll(() => {
    open('main', 'term_main');
    prompt('a1', 'main', DAY + 100, '배포 화면을 고쳐 줘');
    call('m1', 'main', DAY + 110, { input: 10 });
    for (const [id, terminal] of [['lead', 'term_lead'], ['deep', 'term_deep'], ['asked', 'term_asked'], ['lost', 'term_lost'], ['two', 'term_two']] as const) open(id, terminal, true);
    mail('lead', DAY + 200, 'term_main');
    call('w1', 'lead', DAY + 210, { input: 900 });
    mail('deep', DAY + 300, 'term_lead');
    call('w2', 'deep', DAY + 310, { input: 800 });
    prompt('a2', 'main', DAY + 400, '다른 일을 해 줘');
    mail('lead', DAY + 500, 'term_deep', 'status');
    mail('asked', DAY + 600, 'term_lead');
    call('w3', 'asked', DAY + 610, { input: 700 });
    mail('lost', DAY + 700, 'term_gone');
    call('w4', 'lost', DAY + 710, { input: 600 });
    mail('two', DAY + 800, 'term_main');
    createEvent(db.instance, { event_id: 'm-two', event_type: 'PostToolBatch', session_id: 'two', timestamp: DAY + 802, payload: JSON.stringify({ out: 'msg_2b dispatch from term_lead' }) });
    call('w5', 'two', DAY + 810, { input: 500 });
    prompt('n-main', 'main', DAY + 900, '<task-notification>끝남</task-notification>', 'auto');
    call('m2', 'main', DAY + 910, { input: 400 });
  });

  it('맡긴 대화에서 그때까지 마지막으로 한 내 말을 준다. 팀장을 거쳐도 거슬러 간다', async () => {
    expect([await askOf('lead'), await askOf('deep')]).toEqual([[null, '배포 화면을 고쳐 줘'], [null, '배포 화면을 고쳐 줘']]);
    expect((await get(`?from=${DAY}&limit=1`)).rows[0]!.from).toEqual({ sessionId: 'main', turnId: 'a1-turn', ask: '배포 화면을 고쳐 줘' });
  });
  it('맡기는 메일로 이어지지 않거나, 터미널을 모르거나, 둘이 맡겼으면 지어내지 않는다', async () => {
    expect([await askOf('asked'), await askOf('lost'), await askOf('two')]).toEqual([[null, undefined], [null, undefined], [null, undefined]]);
  });
  it('알림으로 이어진 일은 같은 대화의 내 말에서 나왔다', async () => expect(await askOf('main')).toEqual([null, '다른 일을 해 줘']));
  it('내 부탁은 limit 밖에 있어도 준다', async () => {
    const { rows, mine } = await get(`?from=${DAY}&limit=1`);
    expect([rows.map((r) => r.sessionId), mine?.requestId, mine?.from]).toEqual([['lead'], 'a1', null]);
  });
});

it('기간을 주지 않으면 오늘이다', async () => {
  const midnight = new Date().setHours(0, 0, 0, 0);
  createSession(db.instance, { id: 'now', project_name: 'shop', started_at: midnight - 10 });
  prompt('y', 'now', midnight - 5, '어제 한 부탁');
  call('cy', 'now', midnight - 4, { input: 900 });
  prompt('t', 'now', midnight, '오늘 한 부탁');
  call('ct', 'now', midnight, { input: 100 });
  const { weight, rows } = await get('');
  expect([weight, rows.map((r) => r.ask)]).toEqual([100, ['오늘 한 부탁']]);
  expect((await get(`?to=${midnight - 1}`)).rows.map((r) => r.ask)).toEqual(['어제 한 부탁']);
});
