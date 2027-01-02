/**
 * 「문서」의 최근 30일은 오늘을 넣어 날짜로 30일이다.
 *
 * 첫 화면, 상세, 날짜 칸, 프로젝트별 비교가 같은 기간을 세고, 자정이 지나면 쥐고 있던 값 없이 함께 하루 옮겨 간다.
 */
import { afterAll, beforeAll, beforeEach, expect, it, setSystemTime } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, addForkedCall, createRequest, createSession } from '@spyglass/storage';
import type { DocAsks, DocDays } from '@spyglass/types';
import { apiRouter } from '../api';
import { resolveDoc } from '../docs-health/doc-copies';
import { buildDocProjects, clearDocProjectsMemo } from '../docs-health/doc-projects';
import { clearDocsHealthCache, computeDocsHealth, setDocsHealthRunner } from '../hit-rate/service';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-docs-window-')));
/** 프로젝트 「가나」의 폴더. */
const ROOT = join(TMP, '가나');
const SEC = 1_000;
const MIN = 60 * SEC;
/** n일 전 그날의 시각. -1 은 내일이다. */
const TODAY = new Date().setHours(0, 0, 0, 0);
const at = (daysAgo: number, h = 0, m = 0): number => {
  const d = new Date(TODAY);
  d.setDate(d.getDate() - daysAgo);
  return d.setHours(h, m, 0, 0);
};

let db: SpyglassDatabase;
let docId = 0;
let seq = 0;
const req = (session: string, turn: string, ts: number, p: Record<string, unknown>): void => {
  createRequest(db.instance, {
    id: `r${++seq}`, session_id: session, turn_id: turn, timestamp: ts, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p,
  } as never);
};
/** 요청 하나. 문서를 부르거나(called), 규칙이 부르라고 한 일을 손으로 한다(missed). */
const ask = (project: string, ts: number, how: 'called' | 'missed'): void => {
  const turn = `t${++seq}`;
  const session = `s-${turn}`; // 한 대화에서 부른 뒤의 것은 이미 실려 있어 놓친 것이 아니다
  createSession(db.instance, { id: session, project_name: project, started_at: ts });
  req(session, turn, ts, { type: 'prompt', preview: '정리해 줘', prompt_origin: 'human', payload: JSON.stringify({ prompt: '정리해 줘', cwd: ROOT }) });
  req(session, turn, ts + SEC, how === 'called'
    ? { type: 'tool_call', event_type: 'tool', tool_name: 'Skill', tool_detail: 'commit' }
    : { type: 'tool_call', event_type: 'tool', tool_name: 'Bash', tool_detail: 'git commit -m a', payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command: 'git commit -m a' } }) });
};

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  mkdirSync(join(ROOT, '.claude/skills/commit'), { recursive: true });
  writeFileSync(join(ROOT, '.claude/skills/commit/SKILL.md'), '---\nname: commit\n---\n');
  writeFileSync(join(ROOT, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n');
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  docId = (db.instance.query(`INSERT INTO meta_documents (type, name, source, source_root, file_path, description, first_seen_at)
    VALUES ('skill', 'commit', 'projectSettings', ?, ?, '커밋합니다', 0) RETURNING id`).get(ROOT, join(ROOT, '.claude/skills/commit/SKILL.md')) as { id: number }).id;

  for (const how of ['called', 'missed'] as const) {
    ask('가나', at(30, 15), how); // 한낮에 보면 30×24시간 안이지만 30일 전이다
    ask('가나', at(29) - MIN, how); // 첫날 0시의 바로 앞
    ask('가나', at(29), how); // 첫날 0시
  }
  for (let n = 0; n < 3; n++) ask('가나', at(28, 1 + n), 'missed');
  for (const [days, h] of [[5, 9], [5, 10], [2, 11]] as const) ask('가나', at(days, h), 'missed');
  ask('가나', at(2, 12), 'called');
  ask('', at(4, 9), 'missed');
  ask('', at(3, 9), 'missed');
  ask('', at(3, 10), 'called');
});
beforeEach(() => {
  clearDocsHealthCache();
  clearDocProjectsMemo();
  setDocsHealthRunner({
    compute: async (range, now) => computeDocsHealth(db.instance, range, now),
    computeTurnHits: () => Promise.reject(new Error('unused')),
    docProjects: async (id, range, misses) => buildDocProjects(db.instance, resolveDoc(db.instance, id)!, range, misses),
  });
});
afterAll(() => {
  setSystemTime();
  setDocsHealthRunner(null);
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

/** 화면처럼 세는 중이면 다시 읽는다. */
async function read<T>(path: string): Promise<T> {
  for (let i = 0; i < 50; i++) {
    const res = (await apiRouter(new Request(`http://x/api/${path}`), db.instance))!;
    if (res.status !== 202) return (await res.json() as { data: T }).data;
    await new Promise((ok) => setTimeout(ok, 1));
  }
  throw new Error(`no answer: ${path}`);
}
interface Row { project: string; called: number; rule_miss: number }
const sum = (rows: readonly Row[], key: 'called' | 'rule_miss'): number => rows.reduce((n, r) => n + r[key], 0);

/** 네 자리가 말하는 수. */
async function counts() {
  const health = await read<{ range: { from: number }; docs: Array<{ id: number; turns: number; rule: { manual_turns: number } }> }>('docs-health');
  const first = health.docs.find((d) => d.id === docId)!;
  const asks = await read<DocAsks>(`docs-health/docs/${docId}/asks`);
  const { rows } = await read<{ rows: Row[] }>(`docs-health/docs/${docId}/projects`);
  const days = await read<DocDays>('picture/docs');
  const flow = await read<{ range: { from: number } }>('docs-health/flow');
  return {
    from: [health.range.from, flow.range.from, new Date(`${days.from}T00:00:00`).getTime()],
    missed: [first.rule.manual_turns, asks.missed.length, sum(rows, 'rule_miss')],
    called: [first.turns, asks.called.length, sum(rows, 'called'), days.docs[0]!.days.reduce((n, d) => n + d.calls, 0)],
  };
}

it('한낮에도 첫날의 0시부터 세고, 네 자리의 수가 같다', async () => {
  setSystemTime(at(0, 12));
  expect(await counts()).toEqual({ from: Array(3).fill(at(29)), missed: [9, 9, 9], called: [3, 3, 3, 3] });
});

it('자정이 지나면 미리 세어 둔 값이 남지 않고 모두 하루 옮겨 간다', async () => {
  setSystemTime(at(0, 23, 58));
  expect(await counts()).toEqual({ from: Array(3).fill(at(29)), missed: [9, 9, 9], called: [3, 3, 3, 3] });
  setSystemTime(at(-1, 0, 1));
  expect(await counts()).toEqual({ from: Array(3).fill(at(28)), missed: [8, 8, 8], called: [2, 2, 2, 2] });
});

it('프로젝트를 모르는 대화의 것은 이름이 빈 한 줄이고, 그런 대화가 없으면 줄이 없다', async () => {
  setSystemTime(at(0, 12));
  const path = `docs-health/docs/${docId}/projects`;
  expect((await read<{ rows: Row[] }>(path)).rows).toEqual([expect.objectContaining({ project: '가나', called: 2, rule_miss: 7 }), expect.objectContaining({ project: '', called: 1, rule_miss: 2 })]);
  expect((await read<{ rows: Row[] }>(`${path}?from=${at(2)}`)).rows.map((r) => r.project)).toEqual(['가나']);
});

it.each([['프로젝트 문서를 등록되지 않은 프로젝트에서', 'projectSettings'], ['공용 문서를 사람 글이 없는 프로젝트에서', 'userSettings']])('%s 불러도 더하면 문서의 부른 수와 같고, 보낸 글이 없는 것은 내 요청에 없다', async (_name, source) => {
  setSystemTime(at(0, 12));
  const was = db.instance.query('SELECT source, source_root FROM meta_documents WHERE id = ?').get(docId) as { source: string; source_root: string };
  const put = (from: string, root: string | null): void => void db.instance.query('UPDATE meta_documents SET source = ?, source_root = ? WHERE id = ?').run(from, root, docId);
  createSession(db.instance, { id: 's-far', project_name: '다라', started_at: at(1, 9) });
  req('s-far', 't-far', at(1, 9), { type: 'tool_call', event_type: 'tool', tool_name: 'Skill', tool_detail: 'commit' });
  try {
    if (source === 'userSettings') put(source, null);
    const { docs } = await read<{ docs: Array<{ id: number; turns: number }> }>('docs-health');
    const asks = await read<DocAsks>(`docs-health/docs/${docId}/asks`);
    const { rows } = await read<{ rows: Row[] }>(`docs-health/docs/${docId}/projects`);
    expect([docs.find((d) => d.id === docId)!.turns, sum(rows, 'called'), asks.called.length]).toEqual([4, 4, 3]);
    expect(rows).toContainEqual(expect.objectContaining({ project: '다라', called: 1 }));
  } finally {
    put(was.source, was.source_root);
    db.instance.query("DELETE FROM requests WHERE session_id = 's-far'").run();
  }
});

it('갈라 실행된 것은 부른 대화의 프로젝트에 들고, 모르는 줄에는 모르는 대화의 것만 든다', async () => {
  setSystemTime(at(0, 12));
  const path = `docs-health/docs/${docId}/projects`;
  const sessions = [['s-known', '가나'], ['s-other', '다라'], ['s-unknown', '']] as const;
  for (const [id, project_name] of sessions) {
    createSession(db.instance, { id, project_name, started_at: at(1, 9) });
    req(id, `t-${id}`, at(1, 9), { type: 'prompt', preview: '정리해 줘', prompt_origin: 'human' });
    addForkedCall(db.instance, { tool_use_id: `u-${id}`, session_id: id, turn_id: `t-${id}`, called_at: at(1, 9) + SEC, name: 'commit' });
  }
  try {
    const { rows } = await read<{ rows: Row[] }>(path);
    expect(Object.fromEntries(rows.map((r) => [r.project, r.called]))).toEqual({ 가나: 3, 다라: 1, '': 2 });
    const health = await read<{ docs: Array<{ id: number; turns: number }> }>('docs-health');
    expect(health.docs.find((d) => d.id === docId)!.turns).toBe(sum(rows, 'called'));
  } finally {
    for (const [id] of sessions) { db.instance.query('DELETE FROM requests WHERE session_id = ?').run(id); db.instance.query('DELETE FROM forked_skill_calls WHERE session_id = ?').run(id); }
  }
});
