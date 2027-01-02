/**
 * 앞서 부른 문서를 놓침으로 세지 않는다 — 기록에서 화면의 수까지.
 *
 * 압축되면 부른 스킬의 글이 빠지고 Claude Code 가 일부를 다시 싣는다. 다시 실린 것은 프록시가 받은 본문이나 대화 기록 파일에서 본다.
 * 대화마다 commit 을 부르고, 압축하고, 직접 커밋한다. 무엇이 보이느냐만 다르다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createEvent, createProxyRequest, createRequest, createSession, listTurnHitSummary } from '@spyglass/storage';
import { apiRouter } from '../api';
import { resolveDoc } from '../docs-health/doc-copies';
import { buildDocProjects } from '../docs-health/doc-projects';
import { snapshotTurnHits } from '../docs-health/turn-snapshot';
import { buildSessionMisses } from '../hit-rate/session-misses';
import { clearDocsHealthCache, computeDocsHealth, computeTurnHits, setDocsHealthRunner } from '../hit-rate/service';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-reloaded-')));
const ROOT = join(TMP, 'hub');
const SEC = 1_000;
const MIN = 60 * SEC;
const DAY = 86_400_000;
const NOW = Date.now();
/** 이때 부르고, 10분에 압축하고, 20분에 직접 실행한다. */
const T0 = NOW - 2 * DAY;
let db: SpyglassDatabase;
let seq = 0;

const req = (session: string, turn: string, at: number, p: Record<string, unknown>): void => void createRequest(db.instance, { id: `r${++seq}`, session_id: session, turn_id: `${session}-${turn}`, timestamp: at, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p } as never);
const prompt = (session: string, turn: string, at: number, text = '정리해 줘', slash?: string): void =>
  req(session, turn, at, { type: 'prompt', preview: text, prompt_origin: 'human', payload: JSON.stringify({ prompt: text, cwd: ROOT }), slash_command: slash });
const bash = (session: string, turn: string, at: number, command = 'git commit -m a'): void =>
  req(session, turn, at, { type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command, payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command } }) });
const skill = (session: string, turn: string, at: number, name = 'commit'): void =>
  req(session, turn, at, { type: 'tool_call', tool_name: 'Skill', event_type: 'tool', tool_detail: name });
const compact = (session: string, at: number, file?: string): void => {
  for (const [type, source, t] of [['PreCompact', undefined, at], ['SessionStart', 'compact', at + 30 * SEC], ['PostCompact', undefined, at + 30 * SEC + 50]] as const) {
    createEvent(db.instance, { event_id: `e${++seq}`, event_type: type, session_id: session, timestamp: t, source, transcript_path: file, payload: JSON.stringify(source ? { source } : {}) } as never);
  }
};
const TEXT = (names: string[]): string => `안내\nThe following skills were invoked EARLIER in this session (before the conversation was compacted).\n\n${names.map((n) => `### Skill: ${n}\nPath: projectSettings:${n}\n\n글`).join('\n\n')}`;
const sent = (session: string, at: number, ...messages: Array<{ role: string; content: unknown }>): void =>
  createProxyRequest(db.instance, {
    id: `p${++seq}`, timestamp: at, method: 'POST', path: '/v1/messages', session_id: session, tools_count: 9, messages_count: messages.length,
    payload: Bun.zstdCompressSync(Buffer.from(JSON.stringify({ model: 'm', messages }))), payload_algo: 'zstd',
  });
const file = (session: string, ...lines: object[]): string => {
  const path = join(TMP, `${session}.jsonl`);
  writeFileSync(path, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  return path;
};
const reloadLine = (at: number, names: string[]): object =>
  ({ type: 'attachment', isSidechain: false, timestamp: new Date(at).toISOString(), attachment: { type: 'invoked_skills', skills: names.map((name) => ({ name, path: `projectSettings:${name}`, content: '글' })) } });

/** 부르고 → 압축하고 → 직접 커밋한다. */
const talk = (session: string, transcript?: string): void => {
  createSession(db.instance, { id: session, project_name: 'hub', started_at: T0 });
  prompt(session, 'A', T0); skill(session, 'A', T0 + SEC);
  compact(session, T0 + 10 * MIN, transcript);
  prompt(session, 'B', T0 + 19 * MIN); bash(session, 'B', T0 + 20 * MIN);
};

const get = async (path: string): Promise<any> => {
  for (let i = 0; i < 50; i++) {
    const res = await apiRouter(new Request(`http://127.0.0.1:45491${path}`), db.instance);
    if (res.status !== 202) return ((await res.json()) as { data: unknown }).data;
    await new Promise((ok) => setTimeout(ok, 5));
  }
  throw new Error('still computing');
};
const verdicts = (): Record<string, string> => Object.fromEntries(listTurnHitSummary(db.instance, { fromTs: 0, toTs: NOW })
  .filter((r) => r.turn_id.endsWith('-B') && r.doc === 'commit').map((r) => [r.session_id, r.held_why ?? r.verdict]));

beforeAll(async () => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n- 알림은 `Skill("notify")` 로만 하고 `curl` 을 직접 부르지 않습니다.\n');
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  for (const name of ['commit', 'notify']) db.instance.query("INSERT INTO meta_documents (type, name, source, source_root, description) VALUES ('skill', ?, 'projectSettings', ?, '설명')").run(name, ROOT);

  talk('body'); // 압축 뒤의 첫 요청에 실려 있다
  sent('body', T0 + 11 * MIN, { role: 'user', content: '요약' }, { role: 'system', content: [{ type: 'text', text: TEXT(['push', 'commit']) }] });
  talk('dropped'); // 다른 스킬만 다시 실렸다
  sent('dropped', T0 + 11 * MIN, { role: 'system', content: TEXT(['push']) });
  talk('quoted'); // 그 문장을 사용자가 옮겨 적었을 뿐이다
  sent('quoted', T0 + 11 * MIN, { role: 'user', content: TEXT(['commit']) });
  talk('stale'); // 압축하기 전의 요청에는 앞 압축이 실은 글이 남아 있다
  sent('stale', T0 + 10 * MIN - SEC, { role: 'system', content: TEXT(['commit']) });
  talk('blind'); // 아무것도 없다
  talk('early', file('early', reloadLine(T0 + 10 * MIN + 10 * SEC, ['commit']))); // 끝났다는 표시보다 20초 앞에 적혔다
  talk('late', file('late', { type: 'user', text: '"type":"invoked_skills"' }, reloadLine(T0 + 5 * MIN, ['commit']), reloadLine(T0 + 11 * MIN, ['push']))); // 앞 압축의 것은 치지 않는다
  talk('gone', join(TMP, 'no-such-file.jsonl'));

  for (const id of ['slash', 'plain', 'other']) createSession(db.instance, { id, project_name: 'hub', started_at: T0 });
  prompt('slash', 'A', T0, '/commit', 'commit'); // `/이름` 으로만 부른 대화의 압축도 본다
  compact('slash', T0 + 10 * MIN);
  prompt('slash', 'B', T0 + 19 * MIN); bash('slash', 'B', T0 + 20 * MIN);
  prompt('plain', 'A', T0); skill('plain', 'A', T0 + SEC); // 압축이 없다
  prompt('plain', 'B', T0 + 19 * MIN); bash('plain', 'B', T0 + 20 * MIN);
  prompt('other', 'B', T0 + 19 * MIN); bash('other', 'B', T0 + 20 * MIN); // 이 대화에서는 부른 적이 없다
  createSession(db.instance, { id: 'away', project_name: 'guest', started_at: T0 }); // 문서가 등록되지 않은 프로젝트의 대화가 그 저장소에서 실행했다
  prompt('away', 'B', T0 + 19 * MIN); bash('away', 'B', T0 + 20 * MIN);
  prompt('other', 'C', T0 + DAY); bash('other', 'C', T0 + DAY + SEC, 'curl https://example.com');
  setDocsHealthRunner({
    compute: async (range, now) => computeDocsHealth(db.instance, range, now),
    computeTurnHits: async (range, now) => computeTurnHits(db.instance, range, now),
    docProjects: async (id, range, misses) => buildDocProjects(db.instance, resolveDoc(db.instance, id)!, range, misses),
  });
  await snapshotTurnHits(db.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
});
afterAll(() => {
  setDocsHealthRunner(null);
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('앞서 부른 문서', () => {
  it('실려 있던 것이 보이면 사용 중, 압축되어 모르면 세지 않고, 부른 적이 없을 때만 놓침이다', () => {
    expect(verdicts()).toEqual({
      body: 'guided', early: 'guided', plain: 'guided',
      dropped: 'compacted', quoted: 'compacted', stale: 'compacted', blind: 'compacted', late: 'compacted', gone: 'compacted', slash: 'compacted',
      other: 'manual', away: 'manual',
    });
  });

  it('첫 화면의 수, 상세의 목록, 날짜 칸, 프로젝트별 비교, 함께 사용된 문서, 대화의 줄이 같은 수를 센다', async () => {
    const health = await get('/api/docs-health');
    const row = health.docs.find((d: { name: string }) => d.name === 'commit');
    const hit = health.rule_hits.find((h: { doc: string }) => h.doc === 'commit');
    expect(row.rule).toMatchObject({ called_turns: 13, manual_turns: 2, held_turns: 7, compacted_turns: 7 });
    expect(row.rate).toMatchObject({ rule_miss: 2, denominator: 15 });
    expect(hit.missed_days.map((d: { n: number }) => d.n)).toEqual([2]);
    expect((await get(`/api/docs-health/docs/${row.id}/asks`)).missed.map((a: { turnId: string }) => a.turnId).sort()).toEqual(['away-B', 'other-B']);
    expect((await get(`/api/docs-health/docs/${row.id}/projects`)).rows).toEqual(['hub', 'guest'].map((project) => expect.objectContaining({ project, rule_miss: 1, has_rule: true })));
    expect(health.summary.needs_fix).toBe(1);
    const misses = (id: string): string[] => buildSessionMisses(db.instance, id, { now: NOW }).turns.flatMap((t) => t.misses.map((m) => m.doc));
    expect([misses('other'), misses('blind'), misses('body')]).toEqual([['commit'], [], []]);
  });

  it('명령 이름 하나뿐인 규칙의 문서는 어디에서도 놓침을 세지 않는다', async () => {
    const health = await get('/api/docs-health');
    const row = health.docs.find((d: { name: string }) => d.name === 'notify');
    expect(row.rule).toMatchObject({ broad: true, manual_turns: 0, hit_rate: null });
    expect(row.rate.denominator).toBe(0);
    expect(health.rule_hits.find((h: { doc: string }) => h.doc === 'notify').missed_days).toEqual([]);
    expect(await get(`/api/docs-health/docs/${row.id}/asks`)).toMatchObject({ missed: [], words: [] });
    expect((await get(`/api/docs-health/docs/${row.id}/projects`)).rows[0].rule_miss).toBe(0);
    expect(listTurnHitSummary(db.instance, { fromTs: 0, toTs: NOW }).filter((r) => r.doc === 'notify')).toEqual([]);
  });

  it('조회 기간보다 앞에서 부른 것도 부른 것이다. 원본이 지워졌으면 저장된 판정에서 본다', async () => {
    const manual = async (from: number): Promise<number> => {
      clearDocsHealthCache();
      return (await get(`/api/docs-health?from=${from}`)).rule_hits.find((h: { doc: string }) => h.doc === 'commit').manual_turns;
    };
    expect(await manual(T0 + 15 * MIN)).toBe(2);
    db.instance.query("DELETE FROM requests WHERE turn_id = 'plain-A'").run();
    expect(await manual(T0 + 15 * MIN)).toBe(2);
    db.instance.query("DELETE FROM turn_hit_summary WHERE turn_id = 'plain-A'").run();
    expect(await manual(T0 + 15 * MIN)).toBe(3);
  });
});
