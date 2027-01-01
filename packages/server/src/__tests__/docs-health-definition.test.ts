/**
 * 문서 건강 — 규칙·놓침·판정 후보가 화면에 보이는 벌(docs-health/doc-copies 기준 벌)에서 온다.
 *
 * 같은 이름의 벌마다 설명·수동 전용 여부·규칙이 다를 때:
 *  - 작업 복사본의 규칙·설명·수동 여부는 쓰지 않는다.
 *  - 프로젝트로 좁히면 그 프로젝트와 사용자 공용 규칙만 쓰고, 설명과 수동 여부도 그 프로젝트의 벌이다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { computeDocsHealth } from '../hit-rate/service';

const NOW = Date.now();
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-definition-')));
const ONE = join(TMP, 'one');
const TWO = join(TMP, 'two');
const COPY = join(ONE, '.worktrees', 'a');
const USER = join(TMP, 'user');
let db: SpyglassDatabase;
let seq = 0;

const req = (p: Record<string, unknown>): void => {
  seq += 1;
  createRequest(db.instance, { id: `r${seq}`, timestamp: NOW - 60_000 + seq * 10, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p } as never);
};
const prompt = (session: string, turn: string, text: string, cwd: string): void =>
  req({ session_id: session, turn_id: turn, type: 'prompt', preview: text, payload: JSON.stringify({ prompt: text, cwd }) });
const bash = (session: string, turn: string, command: string, cwd: string): void =>
  req({
    session_id: session, turn_id: turn, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command,
    payload: JSON.stringify({ cwd, tool_name: 'Bash', tool_input: { command } }),
  });
const doc = (root: string, name: string, description: string, manual = false): void => {
  db.instance.query(
    `INSERT INTO meta_documents (type, name, source, source_root, file_path, description, frontmatter_json, first_seen_at) VALUES ('skill', ?, ?, ?, ?, ?, ?, 0)`,
  ).run(name, root === USER ? 'userSettings' : 'projectSettings', root, join(root, '.claude/skills', name, 'SKILL.md'), description, manual ? '{"disable-model-invocation":true}' : null);
};
const repo = (root: string, rules: string): void => {
  mkdirSync(join(root, '.git'), { recursive: true });
  writeFileSync(join(root, 'CLAUDE.md'), rules);
};
const health = (project?: string) => computeDocsHealth(db.instance, { from: NOW - 86_400_000, to: NOW, project }, NOW);

beforeAll(() => {
  repo(ONE, '- 배포는 `Skill("deploy")` 로만 한다. `make deploy` 금지.\n- 정리는 `Skill("notes")` 로만 한다. `make notes` 금지.\n');
  repo(TWO, '- 배포는 `Skill("deploy")` 로만 한다. `npm run deploy` 금지.\n');
  repo(COPY, '- 배포는 `Skill("deploy")` 로만 한다. `fly deploy` 금지.\n');
  mkdirSync(USER);
  writeFileSync(join(USER, 'CLAUDE.md'), '- 공용 배포는 `Skill("deploy")` 로만 한다. `helm upgrade` 금지.\n');

  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  // 작업 복사본이 먼저 등록돼 번호가 더 작다.
  doc(COPY, 'deploy', '달력에 회의 일정을 등록한다');
  doc(ONE, 'deploy', '서버 배포 스크립트를 실행한다');
  doc(TWO, 'deploy', '둘째 프로젝트의 배포', true);
  doc(COPY, 'notes', '회의록 정리');
  doc(ONE, 'notes', '회의록 정리', true);
  doc(USER, 'mine', '공용 문서');
  createSession(db.instance, { id: 's1', project_name: 'one', started_at: NOW - 3_600_000 });
  createSession(db.instance, { id: 's2', project_name: 'two', started_at: NOW - 3_600_000 });
  prompt('s1', 'deploy-words', '서버 배포 스크립트를 실행해 줘', ONE); bash('s1', 'deploy-words', 'make deploy', ONE);
  prompt('s1', 'copy-words', '달력에 회의 일정을 등록해 줘', ONE); bash('s1', 'copy-words', 'make notes', ONE);
  createSession(db.instance, { id: 's3', project_name: 'a', started_at: NOW - 3_600_000 });
  prompt('s3', 'in-copy', '배포 스크립트 실행 부탁, 서버는 둘이야', COPY);
  prompt('s2', 'two', '둘째 프로젝트의 배포를 해 줘', TWO); bash('s2', 'two', 'npm run deploy', TWO);
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('규칙·놓침·판정 후보는 기준 벌에서 온다', () => {
  const signatures = (v: ReturnType<typeof health>, name: string) => v.rules.filter((r) => r.doc === name).flatMap((r) => r.signatures).sort();
  const hit = (v: ReturnType<typeof health>, name: string) => v.rule_hits.find((h) => h.doc === name);

  it('작업 복사본의 규칙은 쓰지 않고, 프로젝트로 좁히면 그 프로젝트와 사용자 공용 규칙만 쓴다', () => {
    expect(signatures(health(), 'deploy')).toEqual(['helm upgrade', 'make deploy', 'npm run deploy']);
    expect(signatures(health('one'), 'deploy')).toEqual(['helm upgrade', 'make deploy']);
    expect(signatures(health('two'), 'deploy')).toEqual(['helm upgrade', 'npm run deploy']);
  });

  it('수동 전용인지는 화면에 보이는 벌로 정한다 — 복사본이 자동이어도, 다른 프로젝트 벌이 자동이어도', () => {
    const all = health();
    expect(hit(all, 'deploy')).toMatchObject({ auto_invocable: true, manual_turns: 2 });
    expect(hit(all, 'notes')).toMatchObject({ auto_invocable: false, manual_turns: 0 });
    expect(all.summary.needs_fix).toBe(1);
    const two = health('two');
    expect(two.docs.find((d) => d.name === 'deploy')!.auto_invocable).toBe(false);
    expect(hit(two, 'deploy')).toMatchObject({ auto_invocable: false, manual_turns: 0 });
    expect(two.summary.needs_fix).toBe(0);
  });

  it('판정 후보는 기준 벌의 설명으로 고른다 — 수동 전용이면 후보가 없다', () => {
    const turns = (v: ReturnType<typeof health>) => v.miss.docs.find((d) => d.name === 'deploy')?.candidates.map((c) => c.turn_id);
    expect(turns(health())!.sort()).toEqual(['deploy-words', 'in-copy']); // 워크트리에서도 쓸 수 있던 문서다
    expect(turns(health('one'))).toEqual(['deploy-words']);
    expect(turns(health('two'))).toBeUndefined();
  });
});
