/**
 * 문서 건강 — 판정과 표시를 나눈다.
 *
 *  - 판정(놓침·제때 불림·턴 요약·세션 놓침·직접 부름)은 모든 벌의 규칙으로, 명령을 친 저장소의 규칙과 견준다.
 *    작업 복사본(git 워크트리, 따로 복제한 저장소)에서 한 일도 놓침이다.
 *  - 화면에 주는 규칙 목록과 판정 후보를 고르는 설명만 기준 벌(docs-health/doc-copies)에서 온다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { computeDocsHealth, computeTurnHits } from '../hit-rate/service';
import { buildSessionMisses } from '../hit-rate/session-misses';

const NOW = Date.now();
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-definition-')));
const ONE = join(TMP, 'one');
const TWO = join(TMP, 'two');
const TREE = join(ONE, '.worktrees', 'tree'); // git 워크트리 — .git 이 파일이다
const CLONE = join(ONE, '.claude', '.tmp', 'clone'); // 따로 복제한 저장소 — .git 이 폴더다
const USER = join(TMP, 'user');
let db: SpyglassDatabase;
let seq = 0;

const req = (p: Record<string, unknown>): void => {
  seq += 1;
  createRequest(db.instance, { id: `r${seq}`, timestamp: NOW - 60_000 + seq * 10, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p } as never);
};
/** 한 턴 — 사람이 부탁하고, 모델이 cwd 에서 명령을 직접 친다. */
const turn = (session: string, id: string, text: string, cwd: string, command?: string): void => {
  req({ session_id: session, turn_id: id, type: 'prompt', preview: text, payload: JSON.stringify({ prompt: text, cwd }) });
  if (command) {
    req({
      session_id: session, turn_id: id, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command,
      payload: JSON.stringify({ cwd, tool_name: 'Bash', tool_input: { command } }),
    });
  }
};
const doc = (root: string, name: string, description: string, manual = false): void => {
  db.instance.query(
    `INSERT INTO meta_documents (type, name, source, source_root, file_path, description, frontmatter_json, first_seen_at) VALUES ('skill', ?, ?, ?, ?, ?, ?, 0)`,
  ).run(name, root === USER ? 'userSettings' : 'projectSettings', root, join(root, '.claude/skills', name, 'SKILL.md'), description, manual ? '{"disable-model-invocation":true}' : null);
};
const repo = (root: string, rules: string, worktree = false): void => {
  mkdirSync(root, { recursive: true });
  if (worktree) writeFileSync(join(root, '.git'), `gitdir: ${join(ONE, '.git/worktrees/tree')}\n`);
  else mkdirSync(join(root, '.git'));
  writeFileSync(join(root, 'CLAUDE.md'), rules);
};
const range = (project?: string) => ({ from: NOW - 86_400_000, to: NOW, project });
const health = (project?: string) => computeDocsHealth(db.instance, range(project), NOW);
const hit = (name: string, project?: string) => health(project).rule_hits.find((h) => h.doc === name);
const row = (name: string, project?: string) => health(project).docs.find((d) => d.name === name)!;
const missedIn = (session: string) => buildSessionMisses(db.instance, session, { now: NOW }).turns.flatMap((t) => t.misses.map((m) => `${t.turn_id} ${m.doc}`));

beforeAll(() => {
  const shipRule = '- 배포는 `Skill("ship")` 로만 한다. `make ship` 금지.\n';
  repo(ONE, `${shipRule}- 정리는 \`Skill("notes")\` 로만 한다. \`make notes\` 금지.\n`);
  repo(TWO, '- 배포는 `Skill("deploy")` 로만 한다. `npm run deploy` 금지.\n');
  repo(TREE, `${shipRule}- 시험 배포는 \`Skill("ship")\` 로만 한다. \`fly deploy\` 금지.\n`, true);
  repo(CLONE, shipRule);
  mkdirSync(USER);
  writeFileSync(join(USER, 'CLAUDE.md'), '- 공용 배포는 `Skill("ship")` 로만 한다. `helm upgrade` 금지.\n');

  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  // 작업 복사본이 먼저 등록돼 번호가 더 작다.
  doc(TREE, 'ship', '달력에 회의 일정을 등록한다');
  doc(CLONE, 'ship', '달력에 회의 일정을 등록한다');
  doc(ONE, 'ship', '서버 배포 스크립트를 실행한다');
  // 기준 벌(번호가 작은 ONE)은 수동 전용, TWO 에서는 모델이 부른다.
  doc(ONE, 'deploy', '앱 배포', true);
  doc(TWO, 'deploy', '앱 배포');
  doc(ONE, 'notes', '회의록 정리', true);
  doc(TREE, 'notes', '회의록 정리', true);
  doc(USER, 'mine', '공용 문서');
  for (const [id, project] of [['s1', 'one'], ['s2', 'two'], ['tree', 'tree'], ['clone', 'clone'], ['away', 'one']] as const) {
    createSession(db.instance, { id, project_name: project, started_at: NOW - 3_600_000 });
  }
  turn('s1', 'ship-words', '서버 배포 스크립트를 실행해 줘', ONE, 'make ship');
  turn('s1', 'copy-words', '달력에 회의 일정을 등록해 줘', ONE);
  turn('s1', 'notes-direct', '/notes', ONE);
  turn('tree', 'in-tree', '배포 스크립트 실행 부탁, 서버는 둘이야', TREE, 'make ship');
  turn('clone', 'in-clone', '올려 줘', CLONE, 'make ship');
  turn('s2', 'two', '앱 올려 줘', TWO, 'npm run deploy');
  turn('away', 'other-repo', '저쪽 저장소도 올려 줘', TWO, 'npm run deploy');
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('판정은 모든 벌의 규칙으로 한다', () => {
  it('워크트리와 복제한 저장소에서 직접 친 것도 놓침이다 — 문서·턴 요약·세션이 같다', () => {
    expect(hit('ship')!.evidence.map((e) => e.turn_id).sort()).toEqual(['in-clone', 'in-tree', 'ship-words']);
    expect(row('ship').rule!.manual_turns).toBe(3);
    expect(computeTurnHits(db.instance, range(), NOW).rows.filter((r) => r.doc === 'ship' && r.verdict === 'manual').map((r) => r.turn_id).sort()).toEqual(['in-clone', 'in-tree', 'ship-words']);
    expect([missedIn('tree'), missedIn('clone')]).toEqual([['in-tree ship'], ['in-clone ship']]);
  });

  it('수동 전용 문서를 직접 부른 수를 센다', () => {
    expect(health().miss.direct_calls).toContainEqual({ kind: 'skill', name: 'notes', turns: 1 });
    expect(row('notes').auto_invocable).toBe(false);
  });

  it('한 프로젝트에서만 수동 전용이면 다른 프로젝트의 놓침은 남는다 — 행에도 수동 전용으로 보이지 않는다', () => {
    expect(hit('deploy')).toMatchObject({ auto_invocable: true, manual_turns: 2 });
    expect(row('deploy').auto_invocable).toBe(true);
    expect(health().summary.needs_fix).toBe(2);
    expect(missedIn('s2')).toEqual(['two deploy']);
  });

  it('프로젝트로 좁혀도 그 세션이 다른 저장소에서 낸 놓침이 보인다 — 그 규칙도 함께 준다', () => {
    const one = health('one');
    expect(one.rule_hits.find((h) => h.doc === 'deploy')).toMatchObject({ manual_turns: 1, evidence: [expect.objectContaining({ turn_id: 'other-repo' })] });
    expect(one.rules.filter((r) => r.doc === 'deploy').map((r) => r.repo_root)).toEqual([TWO]);
    expect(missedIn('away')).toEqual(['other-repo deploy']);
  });
});

describe('화면에 주는 규칙과 설명은 기준 벌의 것이다', () => {
  const signatures = (name: string, project?: string) => health(project).rules.filter((r) => r.doc === name).flatMap((r) => r.signatures).sort();

  it('규칙 목록에 작업 복사본의 규칙은 없고, 프로젝트로 좁히면 그 프로젝트와 사용자 공용 것만이다', () => {
    expect(signatures('ship')).toEqual(['helm upgrade', 'make ship']);
    expect(signatures('ship', 'one')).toEqual(['helm upgrade', 'make ship']);
    expect(signatures('ship', 'two')).toEqual(['helm upgrade']);
    expect(signatures('notes', 'two')).toEqual([]);
  });

  it('판정 후보는 기준 벌의 설명으로 고른다 — 워크트리에서 부탁한 것도 후보다', () => {
    const turns = health().miss.docs.find((d) => d.name === 'ship')!.candidates.map((c) => c.turn_id).sort();
    expect(turns).toEqual(['in-tree', 'ship-words']);
  });
});
