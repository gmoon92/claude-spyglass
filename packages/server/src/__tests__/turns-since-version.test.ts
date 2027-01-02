/**
 * GET /api/sessions/:id/turns?since_version= — 바뀐 턴만 받아 합친 것이 전체를 다시 받은 것과 글자까지 같다.
 *
 * 서버의 저장 함수로 기록을 하나씩 흘려 넣고, 받는 간격이 다른 화면 넷이 매번 합친 결과를 전체 응답과 견준다. 이미 받은 턴이 나중에
 * 바뀌는 경우(결과·토큰·부모·대체 응답·턴 번호 없는 행·리마인더·컨텍스트 한도·하루 정리)를 모두 지난다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { unlinkSync } from 'node:fs';
import {
  SpyglassDatabase, createProxyRequest, createRequest, createSession, deleteOldData, invalidateModelLimitsCache,
} from '@spyglass/storage';
import { mergeChangedTurns } from '../../../types/src/changed-turns';
import { apiRouter } from '../api';
import { TURNS_KEPT_MAX, changedTurns } from '../domain/turn-versions';
import { persistAssistantTextResponses, persistSubagentChildren, saveRequest } from '../hook/persist';
import { backfillRequestFromProxy } from '../proxy/backfill';

const DB_PATH = `/tmp/spyglass-since-version-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`;
const S = 'live-1';
const T0 = Date.now() - 3_600_000;
const MODEL = 'claude-haiku-4-5'; // 한도 20만 — 다른 세션에서 더 큰 컨텍스트가 보이면 오른다
type Turn = { turn_id: string; turn_index: number; prompt: { window_max: number } | null } & Record<string, unknown>;
interface Answer { data: Turn[]; meta: { total: number; version?: string; partial?: boolean; removed?: string[] } }

let db: SpyglassDatabase;
beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: DB_PATH, autoInit: true });
  for (const id of [S, 'other']) createSession(db.instance, { id, project_name: 'demo-app', started_at: T0 });
});
afterAll(() => {
  db.close();
  invalidateModelLimitsCache();
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(DB_PATH + s); } catch { /* 없음 */ } }
});

async function read(query: string): Promise<Answer> {
  const res = await apiRouter(new Request(`http://localhost/api/sessions/${S}/turns?payload=0&reminders=new${query}`), db.instance);
  expect(res.status).toBe(200);
  return (await res.json()) as Answer;
}

/** 화면 하나 — 가진 것에 바뀐 것만 합친다. */
function screen() {
  let turns: Turn[] = [];
  let version = '';
  return async (): Promise<Answer> => {
    const a = await read(`&since_version=${version}`);
    turns = a.meta.partial ? mergeChangedTurns(turns, a.data, a.meta.removed) : a.data;
    version = a.meta.version!;
    expect(JSON.stringify(turns)).toBe(JSON.stringify((await read('')).data));
    return a;
  };
}

/** 몇 턴만 달라고 한 답이 전체를 받아 자른 것과 같다 — 뒤에서 몇 턴(limit), 어느 번호 뒤(since_turn), 본문과 리마인더를 다 실은 답까지. */
async function sameAsSliced(what: string): Promise<void> {
  for (const form of ['payload=0&reminders=new', 'payload=0', 'reminders=new', '']) {
    const ask = async (query: string): Promise<Answer> =>
      (await apiRouter(new Request(`http://localhost/api/sessions/${S}/turns?${form}${query}`), db.instance)).json() as Promise<Answer>;
    const whole = await ask('');
    for (const n of [1, 2, 3]) {
      const last = await ask(`&limit=${n}`);
      expect([what, form, n, last.data]).toEqual([what, form, n, whole.data.slice(0, n)]);
      expect(last.meta).toMatchObject(whole.meta);
      const after = await ask(`&since_turn=${n}`);
      expect([what, form, n, after.data]).toEqual([what, form, n, whole.data.filter((t) => t.turn_index > n)]);
      expect(after.meta).toMatchObject(whole.meta);
    }
  }
}

it('비밀번호와 키는 나눠 받은 답에서도 가려진다', async () => {
  prompt('secret', 1, { preview: '키는 sk-sample-not-real-0123456789 이다' });
  for (const query of ['', '&since_version=']) {
    const text = JSON.stringify((await read(query)).data);
    expect(text).toContain('[가림]');
    expect(text).not.toContain('sk-sample');
  }
  db.instance.run("DELETE FROM requests WHERE id = 'p-secret'");
});

const tokens = (n: number) => ({ tokens_input: n, tokens_output: n, tokens_total: n * 2 });
const prompt = (turn: string, at: number, more = {}) => createRequest(db.instance, {
  id: `p-${turn}`, session_id: S, timestamp: T0 + at, type: 'prompt', turn_id: turn, model: MODEL, preview: `묻기 ${turn}`, ...tokens(1), ...more,
});
const tool = (id: string, at: number, event_type: 'pre_tool' | 'tool', more = {}) => saveRequest(db.instance, {
  id, session_id: S, project_name: 'demo-app', timestamp: T0 + at, event_type, request_type: 'tool_call', tool_name: 'Agent', tool_detail: 'helper',
  source: 'claude-code-hook', ...tokens(0), payload: JSON.stringify({ tool_use_id: `tu-${id.replace(/^(pre|post)-/, '')}` }), ...more,
});
const block = (b: string): string => `<system-reminder>\n${b}\n</system-reminder>\n`;
const proxy = (id: string, turn: string | undefined, at: number, more = {}) => createProxyRequest(db.instance, {
  id, timestamp: T0 + at, method: 'POST', path: '/v1/messages', status_code: 200, model: MODEL, session_id: S, turn_id: turn,
  tools_count: 20, messages_count: 5, cache_read_tokens: 1_000 + at, ...tokens(3), ...more,
} as never);
const text = (messageId: string, at: number) => ({
  messageId, text: `답 ${messageId}`, timestampMs: T0 + at, model: MODEL, version: null, tokensInput: 5, tokensOutput: 6, cacheCreationTokens: 0, cacheReadTokens: 7,
});
const child = (toolUseId: string, at: number, parentToolUseId: string | null = null) => ({
  toolUseId, toolName: 'Read', toolInput: { file_path: '/Users/someone/a.md' }, timestampMs: T0 + at, model: MODEL,
  tokensInput: 9, tokensOutput: 9, cacheCreationTokens: 0, cacheReadTokens: 0, parentToolUseId,
});
const sql = (q: string, ...p: Array<string | number>) => db.instance.run(q, p);

const STEPS: Array<[what: string, write: () => unknown]> = [
  ['프롬프트 없이 도구 행만 있다(암묵 턴)', () => createRequest(db.instance, { id: 'o1', session_id: S, timestamp: T0 + 1, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', ...tokens(2) })],
  ['암묵 턴의 컨텍스트가 바뀐다', () => proxy('x0', undefined, 2)],
  ['첫 턴이 생겨 턴 번호 없는 행을 흡수한다', () => prompt('t1', 10)],
  ['첫 프록시 기록과 리마인더', () => proxy('x1', 't1', 11, { system_reminder: block('가') + block('나') })],
  ['도구가 시작된다', () => tool('pre-a', 12, 'pre_tool')],
  ['도구가 끝나 같은 행에 합쳐진다', () => tool('post-a', 15, 'tool', { duration_ms: 3, tokens_confidence: 'low', tokens_source: 'unavailable' })],
  ['끝난 행의 빈 토큰을 채운다', () => tool('post-a', 16, 'tool', { ...tokens(8), model: MODEL })],
  ['훅의 대체 응답', () => createRequest(db.instance, { id: 'r-hook', session_id: S, timestamp: T0 + 20, type: 'response', turn_id: 't1', source: 'claude-code-hook', preview: '답 m1', ...tokens(4) })],
  ['진짜 응답이 와서 대체 응답을 지운다', () => persistAssistantTextResponses(db.instance, [text('m1', 21)], { sessionId: S, projectName: 'demo-app' })],
  ['둘째 턴', () => prompt('t2', 100, { prompt_origin: undefined })],
  ['둘째 턴의 리마인더는 새 것만', () => proxy('x2', 't2', 101, { system_reminder: block('가') + block('다') })],
  ['셋째 턴', () => prompt('t3', 200)],
  ['셋째 턴의 리마인더', () => proxy('x3', 't3', 201, { system_reminder: block('다') + block('라') })],
  ['앞 턴에 서브에이전트 행이 늦게 들어온다', () => persistSubagentChildren(db.instance, [child('c1', 13), child('c2', 14)], { parentToolUseId: 'tu-a', sessionId: S, turnId: 't1' })],
  ['그 행의 부모를 바로잡는다', () => persistSubagentChildren(db.instance, [child('c2', 14, 'c1')], { parentToolUseId: 'tu-a', sessionId: S, turnId: 't1' })],
  ['앞 턴의 프록시 기록이 늦게 와 리마인더가 는다 — 뒤 턴의 새 블록이 준다', () => proxy('x1b', 't1', 50, { system_reminder: block('가') + block('라') })],
  ['모델과 토큰을 프록시 값으로 채운다', () => {
    createRequest(db.instance, { id: 'late', session_id: S, timestamp: T0 + 210, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', turn_id: 't3', tokens_source: 'unavailable', ...tokens(0) });
    backfillRequestFromProxy(db.instance, { sessionId: S, model: MODEL, apiRequestId: 'm9', proxyStartMs: T0 + 211, tokensInput: 30, tokensOutput: 40, cacheCreationTokens: 0, cacheReadTokens: 50 } as never);
  }],
  ['입력 출처를 채운다', () => sql("UPDATE requests SET prompt_origin = 'auto' WHERE id = 'p-t2'")],
  ['턴 번호 없는 행의 본문만 채운다', () => sql("INSERT INTO request_payloads (request_id, payload) VALUES ('o1', '{\"a\":1}')")],
  ['system 해시를 나중에 채운다', () => sql("UPDATE proxy_requests SET system_hash = 'h1', system_byte_size = 10 WHERE id = 'x2'")],
  ['다른 세션에서 더 큰 컨텍스트를 본다', () => { proxy('y1', 'z', 300, { session_id: 'other', cache_read_tokens: 300_000 }); invalidateModelLimitsCache(); }],
  ['시작이 앞선 턴이 늦게 들어와 번호가 밀린다', () => prompt('t0', 5)],
  ['행이 턴을 옮긴다', () => sql("UPDATE requests SET turn_id = 't3' WHERE id = 'late' OR tool_use_id = 'c2'")],
  ['턴 하나가 통째로 없어진다', () => sql("DELETE FROM requests WHERE turn_id = 't2'")],
  ['없어진 턴이 다시 생긴다', () => prompt('t2', 100, { preview: '다시' })],
  ['하루 정리가 첫 턴을 가운데서 자른다', () => deleteOldData(db.instance, T0 + 14)],
  ['마지막 턴이 이어진다', () => tool('pre-b', 220, 'pre_tool')],
  ['압축 뒤 컨텍스트가 줄어든다', () => proxy('x3c', 't3', 222, { cache_read_tokens: 10 })],
  ['부탁 없이 시작한 턴', () => createRequest(db.instance, { id: 'n1', session_id: S, timestamp: T0 + 300, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', turn_id: 't4', ...tokens(3) })],
  ['숨긴 행이 먼저인 턴 — 시작은 보이는 행부터다', () => {
    for (const [id, at, event_type] of [['h-pre', 290, 'pre_tool'], ['h-done', 310, 'tool']] as const) createRequest(db.instance, { id, session_id: S, timestamp: T0 + at, type: 'tool_call', tool_name: 'Bash', event_type, turn_id: 't5', ...tokens(1) });
  }],
  ['출처를 모르는 옛 자동 턴', () => { prompt('t6', 400, { preview: '<task-notification>끝</task-notification>' }); sql("UPDATE requests SET prompt_origin = NULL WHERE id = 'p-t6'"); }],
  ['같은 시각에 시작한 두 턴', () => {
    prompt('t8', 500);
    createRequest(db.instance, { id: 'r-t7', session_id: S, timestamp: T0 + 500, type: 'response', turn_id: 't7', ...tokens(1) });
  }],
];

describe('since_version — 합친 결과가 전체와 같다', () => {
  it('기록이 올 때마다, 받는 간격이 다른 화면 넷에서', async () => {
    const screens = [1, 2, 5, STEPS.length].map((every) => ({ every, look: screen() }));
    for (const s of screens) await s.look(); // 빈 세션
    const quiet: string[] = [];
    for (const [i, [what, write]] of STEPS.entries()) {
      const before = JSON.stringify((await read('')).data);
      write();
      if (JSON.stringify((await read('')).data) === before) quiet.push(what); // 아무것도 바꾸지 않는 단계는 시험하는 것이 없다
      for (const s of screens) if ((i + 1) % s.every === 0) await s.look();
      await sameAsSliced(what);
    }
    expect(quiet).toEqual([]);
  });

  it('바뀐 턴만 싣는다', async () => {
    const look = screen();
    expect((await look()).meta.partial).toBe(false);
    expect((await look()).data).toEqual([]);
    createRequest(db.instance, { id: 'r-t3', session_id: S, timestamp: T0 + 230, type: 'response', turn_id: 't3', ...tokens(1) });
    const a = await look();
    expect([a.meta.partial, a.data.map((t) => t.turn_id), a.meta.removed]).toEqual([true, ['t3'], []]);
    sql("DELETE FROM requests WHERE turn_id = 't3'");
    expect((await look()).meta.removed).toEqual(['t3']);
  });

  it('모르는 판 번호면 전체를 주고, 파라미터가 없으면 전과 같은 답이다', async () => {
    const { data, meta } = await read('');
    expect(Object.keys(meta)).toEqual(['total', 'prologue_count', 'auto_count'] as never);
    for (const unknown of ['nope', 'nope.1', `${(await read('&since_version=')).meta.version}9`]) {
      const a = await read(`&since_version=${unknown}`);
      expect([a.meta.partial, JSON.stringify(a.data)]).toEqual([false, JSON.stringify(data)]);
    }
  });

  it('들고 있는 턴이 상한을 넘으면 오래 안 본 것부터 버린다', () => {
    const many = Array.from({ length: TURNS_KEPT_MAX / 2 }, (_, i) => ({ turn_id: `n${i}` }));
    const first = changedTurns(db.instance, 'a', many, '').version;
    const second = changedTurns(db.instance, 'b', many, '').version;
    expect(changedTurns(db.instance, 'a', many, first).partial).toBe(true);
    changedTurns(db.instance, 'c', many, '');
    expect(changedTurns(db.instance, 'b', many, second).partial).toBe(false);
  });
});
