/** GET /api/talks/asks·did·steps·tools·reads·length·raw — 사람의 부탁만 가려 범위를 세우는가. 단계의 모양은 storage talk-asks.test.ts 가 본다. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TalkAsksResponse, TalkDidResponse, TalkLengthResponse, TalkRawResponse, TalkReads, TalkStepsResponse, TalkTools } from '@spyglass/types';
import { createEvent, createProxyRequest, createRequest, createSession, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const dir = mkdtempSync(join(tmpdir(), 'talk-asks-route-'));
const ID = '대화 1';
let db: SpyglassDatabase;
const call = async <T>(what: string, query: Record<string, string>): Promise<{ status: number; data: T }> => {
  const res = await apiRouter(new Request(`http://x/api/talks/${what}?${new URLSearchParams(query)}`), db.instance);
  return { status: res.status, data: ((await res.json()) as { data: T }).data };
};
const T = Date.now() - 60 * 60_000;
const messages = (n: number, size: number) => Array.from({ length: n }, (_, i) => ({ role: 'user', content: `${i}:${'가'.repeat(size)}` }));
const sent = (id: string, session_id: string, at: number, list: object[]): void => {
  createProxyRequest(db.instance, {
    id, session_id, turn_id: id, timestamp: at, method: 'POST', path: '/v1/messages', tools_count: 9, messages_count: 9, tokens_input: 1000, model: 'claude-opus-5-6',
    payload: Bun.zstdCompressSync(JSON.stringify({ messages: list })), payload_algo: 'zstd',
  } as unknown as Parameters<typeof createProxyRequest>[1]);
};

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  createSession(db.instance, { id: ID, project_name: 'shop', started_at: T });
  const add = (id: string, n: number, turn_id: string, p: object): void => {
    createRequest(db.instance, { id, session_id: ID, turn_id, timestamp: T + n, type: 'prompt', ...p } as Parameters<typeof createRequest>[1]);
  };
  add('a1', 1, 't1', { prompt_origin: 'human', preview: '표를\n고쳐 줘' });
  add('e1', 2, 't1', { type: 'tool_call', event_type: 'tool', tool_name: 'Read', tool_detail: '/p/a.ts' });
  add('x1', 3, 't2', { prompt_origin: 'auto', preview: '<task-notification>끝</task-notification>' });
  add('e2', 4, 't2', { type: 'tool_call', event_type: 'tool', tool_name: 'Edit', tool_detail: '/p/a.ts' });
  add('a2', 5, 't3', { preview: '그래프도' });
  add('x2', 6, 't3', { preview: 'You have 1 orchestration message' });
  add('a3', 7, 't3', { prompt_origin: 'human', preview: '색도 바꿔 줘' });
  sent('p1', ID, T + 8, messages(1, 10));
  sent('p2', 'long', T + 8, messages(5, 9_000));
});
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

it('사람의 부탁만 새것부터 준다. 분류 전인 것은 글로 가린다', async () => {
  const { data } = await call<TalkAsksResponse>('asks', { id: ID });
  expect(data.rows.map((r) => [r.id, r.turnId, r.text])).toEqual([['a3', 't3', '색도 바꿔 줘'], ['a2', 't3', '그래프도'], ['a1', 't1', '표를 고쳐 줘']]);
});

it('자동으로 이어 간 턴의 일은 앞 부탁에 들고, 답 없이 끊긴 마지막 부탁은 stopped 다', async () => {
  expect((await call<TalkDidResponse>('did', { id: ID })).data.did).toEqual({ a1: 'edit', a3: 'stopped' });
});

it('tools: 쓴 도구를 준다', async () => {
  const { data } = await call<TalkTools>('tools', { id: ID });
  expect(data.tools.map((t) => [t.kind, t.calls]).sort()).toEqual([['edit', 1], ['read', 1]]);
});

it('reads: 저절로 실린 규칙은 한 번씩, 스킬은 부른 수와 함께 준다. 맡긴 에이전트의 것은 뺀다', async () => {
  const loaded = (event_id: string, file_path: string, more: object = {}): void => {
    createEvent(db.instance, { event_id, event_type: 'InstructionsLoaded', session_id: 'reads', timestamp: T, payload: JSON.stringify({ file_path }), ...more } as Parameters<typeof createEvent>[1]);
  };
  createSession(db.instance, { id: 'reads', project_name: 'shop', started_at: T });
  loaded('l1', '/w/shop/CLAUDE.md');
  loaded('l2', '/w/shop/CLAUDE.md');
  loaded('l3', '/w/shop/sub.md', { agent_id: 'sub' });
  for (const id of ['k1', 'k2']) createRequest(db.instance, { id, session_id: 'reads', turn_id: 't', timestamp: T, type: 'tool_call', event_type: 'tool', tool_name: 'Skill', tool_detail: 'commit' } as Parameters<typeof createRequest>[1]);
  expect((await call<TalkReads>('reads', { id: 'reads' })).data).toEqual({ rules: ['/w/shop/CLAUDE.md'], skills: [{ name: 'commit', calls: 2 }] });
});

describe('steps', () => {
  const askOf = async (turn: string) => (await call<TalkStepsResponse>('steps', { id: ID, turn })).data.ask;

  it('턴이나 부탁의 id 로 찾고, 자동 턴이면 그 앞의 부탁을 준다', async () => {
    expect([await askOf('t1'), await askOf('t2'), await askOf('a2'), await askOf('t3')]).toEqual(['a1', 'a1', 'a2', 'a3']);
  });

  it('다음 부탁 앞까지의 일을 준다', async () => {
    const { data } = await call<TalkStepsResponse>('steps', { id: ID, turn: 't1' });
    expect(data.steps).toEqual([{ kind: 'read', count: 1, name: 'a.ts' }, { kind: 'edit', name: 'a.ts' }]);
  });

  it('모르는 턴은 404, turn 이 없으면 400 이다', async () => {
    expect([(await call('steps', { id: ID, turn: 'no' })).status, (await call('steps', { id: ID })).status]).toEqual([404, 400]);
  });
});

it('길이를 잰 적이 없으면 share 가 null 이다', async () => {
  expect((await call<TalkLengthResponse>('length', { id: 'none' })).data).toEqual({ share: null, basis: null, stage: null, bars: [] });
  expect((await call<TalkLengthResponse>('length', { id: ID })).data).toMatchObject({ stage: null, bars: [1000] });
});

describe('raw', () => {
  it('짧으면 모두 준다. 보관한 것이 없으면 null 이다', async () => {
    const { data } = await call<TalkRawResponse>('raw', { id: ID });
    expect([data.cut, data.text?.includes('0:가')]).toEqual([false, true]);
    expect((await call<TalkRawResponse>('raw', { id: 'none' })).data).toEqual({ text: null, cut: false });
  });

  it('길면 끝의 메시지부터 들어가는 만큼만 준다', async () => {
    const { data } = await call<TalkRawResponse>('raw', { id: 'long' });
    expect([data.cut, data.text?.includes('4:가'), data.text?.includes('2:가')]).toEqual([true, true, false]);
  });
});
