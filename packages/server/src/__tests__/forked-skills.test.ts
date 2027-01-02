/**
 * 갈라 실행된(forked) 스킬: 도구 훅이 오지 않아 묶음 이벤트에만 남는 부름을 문서의 부른 수와 사용된 날에 더한다.
 *
 * 같은 호출은 한 번만 세고, 도구 횟수와 걸린 시간과 오류율은 그대로다. 글이 실리지 않아 뒤 차례의 근거가 아니다.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RECOUNT_KINDS, SpyglassDatabase, backfillDayTotals, createEvent, createRequest, createSession, drainRecountQueue, getDocDays, getMetaDocLastCalls, getMetaDocTurnStats, getMetaUsageDaily,
  getMetadata, listForkedCalls, listMatchCalls, listMetaDocsWithUsage, pruneSummaryTables, recordMetaUsageFailure,
} from '@spyglass/storage';
import { docUses } from '../docs-health/doc-uses';
import { buildDocsOverview } from '../docs-health/overview';
import { TURN_SNAPSHOT_TO_KEY, snapshotTurnHits } from '../docs-health/turn-snapshot';
import { eventsCollectHandler } from '../events';
import { findMissCandidates } from '../hit-rate/miss-candidates';
import { computeDocsHealth, computeRuleMisses, computeTurnHits, setDocsHealthRunner } from '../hit-rate/service';
import { backfillForkedSkills } from '../hook/forked-skills';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-forked-')));
const ROOT = join(TMP, 'hub');
const SEC = 1_000;
const MIN = 60 * SEC;
const DAY = 86_400_000;
const NOW = new Date().setHours(15, 0, 0, 0);
const at = (daysAgo: number, h = 12): number => {
  const d = new Date(NOW);
  d.setDate(d.getDate() - daysAgo);
  return d.setHours(h, 0, 0, 0);
};
const day = (daysAgo: number): string => new Date(at(daysAgo)).toLocaleDateString('en-CA');
const ALL = { fromTs: NOW - 30 * DAY, toTs: NOW + DAY };
const DONE = 'Skill "commit" completed (forked execution).\n\nResult:\n다 했습니다';

let wrapper: SpyglassDatabase;
let db: SpyglassDatabase['instance'];
let seq = 0;

const req = (session: string, ts: number, p: Record<string, unknown>, project = 'hub'): void => {
  createSession(db, { id: session, project_name: project, started_at: ts });
  createRequest(db, { id: `r${++seq}`, session_id: session, timestamp: ts, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p } as never);
};
const prompt = (session: string, turn: string, ts: number, project?: string): void =>
  req(session, ts, { turn_id: turn, type: 'prompt', preview: '정리해 줘', prompt_origin: 'human', payload: JSON.stringify({ prompt: '정리해 줘', cwd: ROOT }) }, project);
const call = (session: string, turn: string, ts: number, id: string, event_type = 'tool', name = 'commit'): void =>
  req(session, ts, { turn_id: turn, type: 'tool_call', tool_name: 'Skill', event_type, tool_detail: name, tool_use_id: id, duration_ms: 40 });
const bash = (session: string, turn: string, ts: number, command: string, id = `b${++seq}`): void =>
  req(session, ts, { turn_id: turn, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command, tool_use_id: id, payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command } }) });
const skillCall = (id: string, text: unknown = DONE, name = 'commit'): Record<string, unknown> => ({ tool_name: 'Skill', tool_use_id: id, tool_input: { skill: name }, tool_response: text });
const batchOf = (session: string, calls: unknown[]) => ({ hook_event_name: 'PostToolBatch', session_id: session, cwd: ROOT, tool_calls: calls });
/** 훅이 보낸 것처럼 받는다. 서버는 하루 안의 때만 그대로 적는다. */
const receive = async (session: string, ts: number, ...calls: unknown[]): Promise<void> => {
  const headers = { 'Content-Type': 'application/json', 'X-Spyglass-Event-Time': String(ts), 'X-Spyglass-Event-Id': `ev${++seq}` };
  const res = await eventsCollectHandler(new Request('http://x/events', { method: 'POST', headers, body: JSON.stringify(batchOf(session, calls)) }), db);
  expect(res.status).toBe(200);
};
/** 이 판 앞에 저장된 묶음. */
const stored = (session: string, ts: number, ...calls: unknown[]): void =>
  createEvent(db, { event_id: `ev${++seq}`, event_type: 'PostToolBatch', session_id: session, timestamp: ts, payload: JSON.stringify(batchOf(session, calls)) } as never);
const fill = (): void => { while (!backfillForkedSkills(db, 2)); };
const calls = (project?: string): number => listMetaDocsWithUsage(db, { ...ALL, project }).find((d) => d.name === 'commit')?.invocations ?? 0;
const recent = Date.now() - 2 * 60 * MIN;

beforeEach(() => {
  wrapper = new SpyglassDatabase({ dbPath: join(TMP, `${++seq}.db`), autoInit: true });
  db = wrapper.instance;
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  mkdirSync(join(ROOT, '.claude', 'skills', 'commit'), { recursive: true });
  const file = join(ROOT, '.claude', 'skills', 'commit', 'SKILL.md');
  writeFileSync(file, '글');
  writeFileSync(join(ROOT, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n');
  db.query(`INSERT INTO meta_documents (type, name, source, source_root, file_path, description, first_seen_at, frontmatter_json)
    VALUES ('skill', 'commit', 'projectSettings', ?, ?, '정리해서 커밋', ?, '{}')`).run(ROOT, file, at(200));
});
afterEach(() => wrapper.close());
afterAll(() => {
  setDocsHealthRunner(null);
  rmSync(TMP, { recursive: true, force: true });
});

describe('적기', () => {
  it('요청 표에 없는 것만 부른 수에 더하고, 차례는 함께 부른 도구의 것이다', async () => {
    prompt('s', 'T1', recent);
    bash('s', 'T1', recent + SEC, 'ls', 'b-with');
    prompt('s', 'T2', recent + MIN);
    await receive('s', recent + 2 * MIN, { tool_name: 'Bash', tool_use_id: 'b-with', tool_response: '' }, skillCall('f1'));
    await receive('s', recent + 3 * MIN, skillCall('f2'));
    expect(listForkedCalls(db).map((c) => [c.turn_id, c.name, c.project_name])).toEqual([['T1', 'commit', 'hub'], ['T2', 'commit', 'hub']]);
    expect(calls()).toBe(2);
  });

  it('도구 기록이 먼저 왔거나, 나중에 오거나, 시작만 있다가 끝나도 한 번이다', async () => {
    prompt('s', 'T1', recent);
    call('s', 'T1', recent + SEC, 'before');
    await receive('s', recent + MIN, skillCall('before'));
    expect(calls()).toBe(1);
    await receive('s', recent + MIN, skillCall('after'));
    expect(calls()).toBe(2);
    call('s', 'T1', recent + MIN, 'after');
    expect(calls()).toBe(2);
    call('s', 'T1', recent + MIN, 'open', 'pre_tool');
    await receive('s', recent + 2 * MIN, skillCall('open'));
    expect(calls()).toBe(3);
    db.query("UPDATE requests SET event_type = 'tool' WHERE tool_use_id = 'open'").run();
    expect(calls()).toBe(3);
    expect(getMetaUsageDaily(db, { name: 'commit' })[0]!.calls).toBe(3);
  });

  it('같은 묶음이 두 번 와도 한 번이다', async () => {
    prompt('s', 'T1', recent);
    await receive('s', recent + MIN, skillCall('f1'));
    await receive('s', recent + 2 * MIN, skillCall('f1'));
    expect(listForkedCalls(db).map((c) => c.called_at)).toEqual([recent + MIN]);
  });

  it('모르는 꼴, 실패한 것, 다른 도구의 출력에 든 같은 글은 적지 않는다', async () => {
    prompt('s', 'T1', recent);
    await receive('s', recent + MIN,
      skillCall('unknown', 'Unknown skill: commit'), skillCall('error', 'Error: (forked execution)'), skillCall('half', 'Skill "commit" completed (forked execution).'),
      skillCall('blocks', [{ type: 'text', text: DONE }]), skillCall('quoted', `앞글\n${DONE}`), skillCall('none', null), null, { ...skillCall('no-name'), tool_input: {} },
      { tool_name: 'Bash', tool_use_id: 'b1', tool_input: { command: 'cat log' }, tool_response: DONE }, { ...skillCall('x'), tool_use_id: undefined });
    await receive('s', recent + MIN);
    expect(listForkedCalls(db)).toEqual([]);
  });
});

describe('지난 30일 채우기', () => {
  it('조금씩 모두 채우고, 두 번 돌려도 같다. 받은 것과 겹쳐도 한 번이다', async () => {
    prompt('s', 'T1', at(12));
    for (let i = 0; i < 5; i++) stored('s', at(12) + MIN, skillCall(`f${i}`));
    stored('s', at(9), skillCall('f0'));
    prompt('s', 'T2', recent);
    await receive('s', recent + MIN, skillCall('live'));
    expect(backfillForkedSkills(db, 2)).toBe(false);
    fill();
    const first = listForkedCalls(db);
    expect(first).toHaveLength(6);
    fill();
    db.query("DELETE FROM metadata WHERE key LIKE 'forked_skill_calls%'").run();
    fill();
    expect(listForkedCalls(db)).toEqual(first);
  });

  it('이미 센 날은 부른 수만 고치고, 놓침은 다시 판정하게 한다', async () => {
    for (const [session, project] of [['s', 'hub'], ['o', 'other']] as const) { prompt(session, 'T1', at(12), project); call(session, 'T1', at(12) + SEC, `plain-${session}`); }
    stored('s', at(12) + MIN, skillCall('f1'), skillCall('f2', DONE, 'review'));
    await judge(NOW - DAY);
    db.query("INSERT INTO proxy_requests (id, session_id, timestamp, method, path, model, tokens_input) VALUES ('p', 's', ?, 'POST', '/v1/messages', 'claude-opus-5-6', 10)").run(at(12));
    while (drainRecountQueue(db, RECOUNT_KINDS) > 0);
    while (!backfillDayTotals(db, NOW));
    const days = () => db.query('SELECT * FROM day_totals ORDER BY day, project_name').all() as Array<Record<string, unknown>>;
    const before = days();
    fill();
    const numbers = new Map(before.map((d) => [d.project_name, d]));
    expect(days().map((d) => [d.project_name, d.doc_calls, d.docs_called])).toEqual([['', 4, 2], ['hub', 3, 2], ['other', 1, 1]]);
    for (const { doc_calls: _c, docs_called: _d, ...rest } of days()) expect(numbers.get(rest.project_name)).toMatchObject(rest);
    expect(getMetadata(db, TURN_SNAPSHOT_TO_KEY)).toBeNull();
  });

  it('갈라 실행된 것이 없으면 아무것도 다시 세지 않는다', async () => {
    prompt('s', 'T1', at(12));
    stored('s', at(12), skillCall('x', 'Unknown skill: commit'));
    await judge(NOW - DAY);
    fill();
    expect(getMetadata(db, TURN_SNAPSHOT_TO_KEY)).not.toBeNull();
  });
});

describe('읽기', () => {
  beforeEach(() => {
    prompt('s', 'T1', at(4));
    call('s', 'T1', at(4) + SEC, 'plain');
    bash('s', 'T1', at(4) + SEC, 'ls');
    recordMetaUsageFailure(db, { sessionId: 's', timestamp: at(4), kind: 'skill', name: 'commit' });
  });
  const facts = () => ({
    requests: db.query('SELECT COUNT(*) AS n, SUM(duration_ms) AS ms, SUM(tokens_total) AS t FROM requests').get(),
    tools: db.query('SELECT * FROM tool_calls ORDER BY id').all(),
    hours: db.query('SELECT * FROM stats_meta_usage_hourly').all(),
    daily: getMetaUsageDaily(db).map(({ calls: _calls, ...r }) => r),
    list: listMetaDocsWithUsage(db, ALL).map(({ total_tokens, total_duration_ms, failures }) => ({ total_tokens, total_duration_ms, failures })),
  });

  it('달라지는 것은 부른 수뿐이고, 부른 수는 어디서나 같다', () => {
    const before = facts();
    stored('s', at(4) + MIN, skillCall('f1'));
    fill();
    expect(facts()).toEqual(before);
    const overview = buildDocsOverview(db, { from: ALL.fromTs, to: NOW }, NOW);
    const seen = {
      list: calls(), project: calls('hub'), other: calls('other'), overview: overview.docs.find((d) => d.name === 'commit')!.calls,
      days: getDocDays(db, NOW).docs.find((d) => d.name === 'commit')!.days, year: getMetaDocLastCalls(db).get('skill\u0000commit')!.calls,
    };
    expect(seen).toEqual({ list: 2, project: 2, other: 0, overview: 2, days: [{ date: day(4), calls: 2 }], year: 2 });
  });

  it('한 차례에 그냥 부름과 갈라 부름이 함께 있으면 차례는 하나다', () => {
    stored('s', at(4) + MIN, skillCall('f1'));
    fill();
    expect(getMetaDocTurnStats(db, ALL).get('skill\u0000commit')).toEqual({ turns: 1, interrupts: 0 });
    expect(getMetaDocTurnStats(db, { ...ALL, project: 'hub' }).get('skill\u0000commit')!.turns).toBe(1);
    expect(getMetaDocTurnStats(db, { ...ALL, project: 'other' }).size).toBe(0);
  });

  it('갈라 부른 것뿐인 날도 사용된 날이다', () => {
    stored('s', at(2), skillCall('f1'));
    fill();
    const list = buildDocsOverview(db, { from: ALL.fromTs, to: NOW }, NOW);
    expect(docUses(db, list, NOW).docs.find((d) => d.name === 'commit')).toMatchObject({ state: 'used', days: [day(4), day(2)] });
  });

  it('대화가 지워져도 프로젝트별 수가 남고, 1년이 지나면 지워진다', () => {
    stored('s', at(4) + MIN, skillCall('f1'));
    fill();
    for (const t of ['requests', 'claude_events', 'sessions']) db.query(`DELETE FROM ${t}`).run();
    expect(getMetaUsageDaily(db, { project: 'hub' }).map((r) => r.calls)).toEqual([2]);
    expect(getMetaUsageDaily(db, { project: 'other' })).toEqual([]);
    expect(pruneSummaryTables(db, NOW, 365).forked_skill_calls).toBe(0);
    expect(pruneSummaryTables(db, NOW + 400 * DAY, 365).forked_skill_calls).toBe(1);
  });

  it('원본이 지워진 기간의 것은 목록의 부른 수에 넣지 않는다', () => {
    stored('s', at(4) + MIN, skillCall('f1'));
    fill();
    db.query("INSERT OR REPLACE INTO metadata (key, value) VALUES ('usage_kept_from', ?)").run(String(at(3)));
    db.query('DELETE FROM requests').run();
    expect(listMetaDocsWithUsage(db, {}).find((d) => d.name === 'commit')!.invocations).toBe(0);
  });
});

/** 판정을 적는다. */
async function judge(now: number): Promise<void> {
  setDocsHealthRunner({ compute: async (range, t) => computeDocsHealth(db, range, t), computeTurnHits: async (range, t) => computeTurnHits(db, range, t) });
  await snapshotTurnHits(db, { now, retentionCutoff: now - 30 * DAY });
}

describe('놓침 판정', () => {
  const verdicts = (from = ALL.fromTs): string[] => computeTurnHits(db, { from, to: NOW }, NOW).rows.filter((r) => r.doc === 'commit').map((r) => `${r.turn_id} ${r.verdict}`);

  it('그 차례에는 부른 것이고, 뒤 차례에는 실려 있지 않다', async () => {
    prompt('s', 'T1', at(6));
    bash('s', 'T1', at(6) + MIN, 'git commit -m a');
    stored('s', at(6) + 2 * MIN, skillCall('f1'));
    prompt('s', 'T2', at(3));
    bash('s', 'T2', at(3) + MIN, 'git commit -m b');
    expect(verdicts()).toEqual(['T1 manual', 'T2 manual']);
    fill();
    expect(verdicts()).toEqual(['T1 called', 'T2 manual']);
    expect(verdicts(at(4))).toEqual(['T2 manual']); // 기간 앞에서 갈라 부른 것도 근거가 아니다
    await judge(NOW);
    expect(verdicts(at(4))).toEqual(['T2 manual']); // 적어 둔 판정도
    expect(computeRuleMisses(db, { from: ALL.fromTs, to: NOW }, NOW).rule_hits.find((h) => h.doc === 'commit')).toMatchObject({ called_turns: 1, guided_turns: 0, manual_turns: 1 });
  });

  it('그 대화에서 그냥 부른 것이 따로 있으면 뒤 차례에 실려 있다', async () => {
    prompt('s', 'T1', at(6));
    call('s', 'T1', at(6) + SEC, 'plain');
    stored('s', at(6) + MIN, skillCall('f1'));
    prompt('s', 'T2', at(3));
    bash('s', 'T2', at(3) + MIN, 'git commit -m b');
    fill();
    expect(verdicts()).toEqual(['T1 called', 'T2 guided']);
    await judge(NOW);
    expect(verdicts(at(4))).toEqual(['T2 guided']);
  });

  it('설명으로 찾는 놓침도 그 차례에서는 빼고, 뒤 차례에서는 부른 적이 없는 것으로 본다', () => {
    prompt('s', 'T1', at(6));
    stored('s', at(6) + MIN, skillCall('f1'));
    fill();
    const text = 'commit 으로 정리해서 커밋해 줘';
    const prompts = [['T1', at(6)], ['T2', at(3)]].map(([turn_id, timestamp]) => ({ session_id: 's', turn_id, timestamp, origin: 'human', text, direct_doc: null, project: 'hub' }));
    const docs = [{ id: 1, kind: 'skill', name: 'commit', description: '정리해서 커밋', global: true, projects: [], first_seen_at: 1, auto_invocable: true }];
    const found = findMissCandidates({ prompts, docs, calls: listMatchCalls(db, ALL) } as never);
    expect(found.summary).toMatchObject({ served_turns: 1, guided_pairs: 0 });
  });
});
