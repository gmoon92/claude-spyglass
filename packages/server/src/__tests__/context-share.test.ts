/**
 * 대화가 찬 몫 — 목록과 그림(호출의 표)과 지금 값(수집한 요청)이 같은 기준으로 나누는지. 기록은 모두 지어낸 것이다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentBasis, detectCurrentContext } from '@spyglass/metrics';
import { createEvent, createProxyRequest, createRequest, createSession, drainRecountQueue, getTalk, RECOUNT_KINDS, runMigrations } from '@spyglass/storage';
import type { TalkShape } from '@spyglass/types';
import { apiRouter } from '../api';
import { syncAssistantTexts } from '../hook/assistant-text-sync';
import { readAlertFacts } from '../alerts/facts';

const BASE = Date.now() - 3_600_000;
const SEC = 1_000;
const OPUS = 'claude-opus-5-5';
const MAIN = 'x-anthropic-billing-header: cc_version=2.1.358.abc; cc_entrypoint=cli; You are Claude Code';
const SUB = 'x-anthropic-billing-header: cc_version=2.1.358.abc; cc_entrypoint=cli; cc_is_subagent=true; You are a Claude agent';
let db: Database;
let n = 0;
const folder = mkdtempSync(join(tmpdir(), 'context-share-'));

interface Sent { model?: string; version?: string | null; system?: string; input?: number; write?: number; output?: number }
/** tokens 만큼 찬 요청 하나. 나머지는 캐시에서 읽은 것이다. */
function sent(talk: string, at: number, tokens: number, { model = OPUS, version = '2.1.358', system = MAIN, input = 0, write = 0, output = 10 }: Sent = {}): void {
  createProxyRequest(db, {
    id: `p${n++}`, timestamp: BASE + at * SEC, method: 'POST', path: '/v1/messages', session_id: talk, turn_id: `${talk}-1`, model,
    tokens_input: input, tokens_output: output, cache_creation_tokens: write, cache_read_tokens: tokens - input - write,
    tools_count: 20, messages_count: 30, system_preview: system, client_user_agent: version && `claude-cli/${version} (external, cli)`,
  } as Parameters<typeof createProxyRequest>[1]);
}
function talk(id: string): void {
  createSession(db, { id, project_name: '가나', started_at: BASE });
  createRequest(db, { id: `t${n++}`, session_id: id, timestamp: BASE, type: 'prompt', event_type: 'prompt', turn_id: `${id}-1`, preview: '지어낸 부탁', prompt_origin: 'human' } as Parameters<typeof createRequest>[1]);
}
const compact = (id: string, at: number): void => {
  const event = (event_type: string, when: number, source: string | null): unknown => createEvent(db, { event_id: `e${n++}`, event_type, session_id: id, timestamp: BASE + when * SEC, source, payload: '{}' } as Parameters<typeof createEvent>[1]);
  event('PreCompact', at, null);
  event('SessionStart', at + 1, 'compact');
};

/** 두 길에서 낸 지금 값. 다르면 떨어진다. */
function now(id: string): { pct: number; max: number; why: string } {
  const c = detectCurrentContext(db, id);
  const listed = getTalk(db, BASE + 10 * SEC, id)!;
  expect([listed.full, listed.basis]).toEqual([c.latest_pct, currentBasis(c)]);
  return { pct: Math.round(c.latest_pct * 100), ...listed.basis! };
}
const shape = async (id: string): Promise<TalkShape> => ((await (await apiRouter(new Request(`http://x/api/picture/talk?id=${id}`), db))!.json()) as { data: TalkShape }).data;

beforeAll(() => {
  db = new Database(':memory:');
  db.run('PRAGMA foreign_keys = ON'); // 실제 연결과 같게
  runMigrations(db);
  for (const id of ['output', 'shrunk', 'helped', 'moved', 'big', 'passed', 'after', 'dipped', 'nameless', 'old', 'own']) talk(id);

  sent('output', 1, 120_000, { input: 2_000, write: 8_000, output: 30_000 });
  sent('shrunk', 1, 360_000);
  compact('shrunk', 2);
  sent('shrunk', 4, 60_000);
  sent('helped', 1, 120_000);
  sent('helped', 2, 300_000, { system: SUB });
  sent('moved', 1, 120_000);
  sent('moved', 2, 120_000, { model: 'claude-haiku-4-5' });
  sent('big', 1, 900_000);
  for (const id of ['passed', 'after', 'dipped']) { sent(id, 1, 396_000); sent(id, 2, 410_000); }
  compact('after', 3);
  sent('after', 5, 60_000);
  sent('dipped', 3, 390_000);
  sent('nameless', 1, 900_000, { version: null });
  sent('old', 1, 900_000, { version: '2.1.335' });

  mkdirSync(join(folder, 'home'), { recursive: true });
  writeFileSync(join(folder, 'home/settings.json'), JSON.stringify({ modelSettings: { [OPUS]: { autoCompactWindow: 200_000 } } }));
  createEvent(db, { event_id: 'own', event_type: 'SessionStart', session_id: 'own', timestamp: BASE, cwd: folder, transcript_path: join(folder, 'home/projects/p/own.jsonl'), payload: '{}' } as Parameters<typeof createEvent>[1]);
  sent('own', 1, 120_000);
  while (drainRecountQueue(db, RECOUNT_KINDS, 2000) > 0);
});
afterAll(() => { db.close(); rmSync(folder, { recursive: true, force: true }); });

describe('지금 찬 몫', () => {
  const cases: Array<[string, string, { pct: number; max: number; why: string }]> = [
    ['출력은 넣지 않는다', 'output', { pct: 30, max: 400_000, why: 'default' }],
    ['압축 뒤의 마지막 호출로 잰다', 'shrunk', { pct: 15, max: 400_000, why: 'default' }],
    ['하위 에이전트의 호출은 보지 않는다', 'helped', { pct: 30, max: 400_000, why: 'default' }],
    ['마지막 호출의 모델로 나눈다', 'moved', { pct: 60, max: 200_000, why: 'model' }],
    ['기준을 넘기면 모델의 한도로 나눈다', 'passed', { pct: 41, max: 1_000_000, why: 'model' }],
    ['넘긴 뒤 조금 줄어도 다음 압축까지 모델의 한도다', 'dipped', { pct: 39, max: 1_000_000, why: 'model' }],
    ['압축하면 기준으로 돌아온다', 'after', { pct: 15, max: 400_000, why: 'default' }],
    ['버전을 모르면 모르는 것으로 둔다', 'nameless', { pct: 90, max: 1_000_000, why: 'unknown' }],
    ['옛 버전은 모델의 한도다', 'old', { pct: 90, max: 1_000_000, why: 'model' }],
    ['그 대화의 설정 폴더를 읽는다', 'own', { pct: 60, max: 200_000, why: 'set' }],
  ];
  for (const [name, id, want] of cases) it(name, () => expect(now(id)).toEqual(want));
});

describe('사용량 수집을 켜지 않은 대화', () => {
  const answer = (at: number, version: string | null, tokens: number): string => JSON.stringify({
    type: 'assistant', timestamp: new Date(BASE + at * SEC).toISOString(), ...(version && { version }),
    message: { id: `msg-${n++}`, model: OPUS, content: [{ type: 'text', text: '지어낸 답' }], usage: { input_tokens: 0, output_tokens: 1, cache_read_input_tokens: tokens } },
  });
  const ask = (id: string, turn: number, at: number): unknown => createRequest(db, { id: `t${n++}`, session_id: id, timestamp: BASE + at * SEC, type: 'prompt', event_type: 'prompt', turn_id: `${id}-${turn}`, preview: '지어낸 부탁', prompt_origin: 'human' } as Parameters<typeof createRequest>[1]);
  const read = (id: string, lines: string[]): void => {
    const path = join(folder, `${id}.jsonl`);
    writeFileSync(path, `${lines.join('\n')}\n`);
    syncAssistantTexts(db, path, { sessionId: id, projectName: '가나' });
    while (drainRecountQueue(db, RECOUNT_KINDS, 2000) > 0);
  };

  it('대화 기록 파일의 버전으로 나누고, 이어 열어 버전이 바뀌면 그 차례부터 바뀐다', async () => {
    talk('unproxied');
    ask('unproxied', 2, 10);
    read('unproxied', [answer(5, '2.1.335', 120_000), answer(12, '2.1.358', 160_000), answer(13, '2.1.358', 200_000)]);
    const { cells } = await shape('unproxied');
    expect(cells.map((c) => [c.peak, c.window_max, c.window_why])).toEqual([[120_000, 1_000_000, 'model'], [200_000, 400_000, 'default']]);
    expect(db.query("SELECT from_ts - ? AS at, version FROM talk_versions WHERE session_id = 'unproxied'").all(BASE)).toEqual([{ at: 0, version: '2.1.335' }, { at: 10 * SEC, version: '2.1.358' }]);
  });

  it('이미 저장한 지난 답의 버전은 채우지 않는다. 모르던 대화가 한꺼번에 아는 대화가 되면 알림이 몰린다', () => {
    talk('stored');
    const line = answer(5, '2.1.358', 900_000);
    const id = `resp-msg-${(JSON.parse(line) as { message: { id: string } }).message.id}`;
    createRequest(db, { id, session_id: 'stored', timestamp: BASE + 5 * SEC, type: 'response', turn_id: 'stored-1' } as Parameters<typeof createRequest>[1]);
    read('stored', [line]);
    expect(db.query("SELECT COUNT(*) AS n FROM talk_versions WHERE session_id = 'stored'").get()).toEqual({ n: 0 });
  });

  it('파일에도 버전이 없으면 모르는 것으로 두고, 대화를 지우면 적어 둔 것도 지운다', async () => {
    talk('bare');
    read('bare', [answer(5, null, 120_000)]);
    expect((await shape('bare')).cells[0]).toMatchObject({ window_max: 1_000_000, window_why: 'unknown' });
    db.run("DELETE FROM sessions WHERE id = 'unproxied'");
    expect(db.query('SELECT COUNT(*) AS n FROM talk_versions').get()).toEqual({ n: 0 });
  });
});

it('그림의 칸은 몫이 가장 큰 호출의 것이고 나눈 값을 함께 준다', async () => {
  const cell = async (id: string) => { const { peak, window_max, window_why } = (await shape(id)).cells[0]!; return [peak, window_max, window_why]; };
  expect(await cell('shrunk')).toEqual([360_000, 400_000, 'default']);
  expect(await cell('moved')).toEqual([120_000, 200_000, 'model']);
  expect(await cell('passed')).toEqual([410_000, 1_000_000, 'model']);
});

it('거의 찬 대화는 알리고, 무엇으로 나눌지 모르는 대화는 알리지 않는다', () => {
  const { contexts } = readAlertFacts(db, BASE + 10 * SEC);
  expect(contexts.map((c) => c.session_id).sort()).toEqual(['big', 'old']);
  expect(contexts.find((c) => c.session_id === 'old')).toEqual({ session_id: 'old', pct: 90, basis: { max: 1_000_000, why: 'model' } });
});
