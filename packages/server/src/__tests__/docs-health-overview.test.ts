/**
 * 문서 건강 첫 판(4.17 HR1·HR7) — /api/docs-health 의 docs·summary·ghost·cleanup 조립.
 *
 * 운영에서 본 모양을 그대로 만든다:
 *  - toy 가 허브의 .claude/skills 폴더를 통째로 링크해 쓴다 → 같은 실제 파일이 카탈로그에 두 행(DF2).
 *    문서 건강은 (종류, 이름) 하나에 한 행, 걸린 프로젝트는 projects·locations 로 보인다(source_roots·sources 를 쉬운 이름으로).
 *  - other 는 이름만 같은 자기 commit 을 갖는다 → 같은 행이고 「내용이 다른 2벌」이다.
 *  - 워크트리·임시 폴더의 작업 복사본은 세지 않는다. 복사본에만 있는 문서는 수와 이름만 따로 준다.
 *  - 이름이 바뀐 뒤에도 옛 이름(gpt-review, 지워진 등록 행이 남아 있다)으로 불린 호출 → 헛도는 호출(ghost).
 *  - 90일 넘게 안 불린 문서 → 정리 후보. 새로 생긴 지 90일이 안 된 문서는 후보가 아니다.
 *  - 규칙 기반 놓침(HR2, meta 워커)의 rule_hits 는 그대로 두고 문서 행에 붙이며, 손볼 문서 수(needs_fix)를 낸다.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession, ensureInterruptSourceSince, upsertMetaDocument } from '@spyglass/storage';
import { scanRoot } from '@spyglass/meta-docs';
import { makeIsWorkCopy } from '../docs-health/doc-copies';
import { buildDocsOverview, mergeDocsHealth, type DocsOverview } from '../docs-health/overview';

const DAY = 86_400_000;
const NOW = Date.now();
let TMP: string;
let HUB: string;
let TOY: string;
let OTHER: string;
let db: SpyglassDatabase;
let seq = 0;

function skill(root: string, name: string, description: string): void {
  const dir = join(root, '.claude', 'skills', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\nbody\n`);
}
function syncRoot(root: string, seenAt: number): void {
  for (const c of scanRoot(root, 'projectSettings', root)) upsertMetaDocument(db.instance, { ...c, seen_at: seenAt });
}
function call(name: string, turn: string, ts: number, opts: { interrupted?: boolean; session?: string } = {}): void {
  seq += 1;
  createRequest(db.instance, {
    id: `r${seq}`, session_id: opts.session ?? 's1', turn_id: turn, timestamp: ts, type: 'tool_call',
    tool_name: 'Skill', tool_detail: name, tool_use_id: `tu${seq}`, event_type: 'tool',
    tool_interrupted: opts.interrupted ? 1 : null, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 1,
  } as never);
}

let overview: DocsOverview;

beforeAll(() => {
  TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-docs-health-')));
  HUB = join(TMP, 'hub');
  TOY = join(TMP, 'toy');
  OTHER = join(TMP, 'other');
  skill(HUB, 'commit', '변경을 커밋한다');
  skill(HUB, 'push', '원격에 올린다');
  skill(HUB, 'old-report', '오래된 보고서');
  skill(HUB, 'fresh', '새로 만든 스킬');
  mkdirSync(join(TOY, '.claude'), { recursive: true });
  symlinkSync(join(HUB, '.claude', 'skills'), join(TOY, '.claude', 'skills'));
  skill(OTHER, 'commit', '다른 프로젝트의 커밋');

  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: 1 });
  const longAgo = NOW - 200 * DAY;
  syncRoot(TOY, longAgo);
  syncRoot(HUB, longAgo);
  syncRoot(OTHER, longAgo);
  upsertMetaDocument(db.instance, { // 생긴 지 열흘 — 정리 후보가 아니다
    ...scanRoot(HUB, 'projectSettings', HUB).find((c) => c.name === 'fresh')!, seen_at: NOW - 10 * DAY,
  });
  db.instance.run(`UPDATE meta_documents SET first_seen_at = ? WHERE name = 'fresh'`, [NOW - 10 * DAY]);

  call('commit', 't1', NOW - 2 * DAY);
  call('commit', 't1', NOW - 2 * DAY + 1000); // 같은 턴 두 번
  call('commit', 't2', NOW - DAY, { interrupted: true });
  call('old-report', 't0', NOW - 120 * DAY); // 120일 전 — 365일 요약에만 의미
  call('gpt-review', 't3', NOW - DAY); // 이름이 바뀌어 등록이 지워진 옛 이름
  db.instance.run(`INSERT INTO meta_documents (type, name, source, source_root, deleted_at) VALUES ('skill', 'gpt-review', 'projectSettings', ?, ?)`, [HUB, NOW - 5 * DAY]);

  // 중단 출처(5.1 K12)는 3일 전에 켜졌다 — 30일 기간은 걸치고, 그보다 앞선 기간은 셀 수 없다.
  ensureInterruptSourceSince(db.instance, NOW - 3 * DAY);
  overview = buildDocsOverview(db.instance, { from: NOW - 30 * DAY, to: NOW }, NOW);
});

afterAll(() => {
  try { db.close(); } catch { /* 이미 닫힘 */ }
  rmSync(TMP, { recursive: true, force: true });
});

const doc = (name: string, root?: string) =>
  overview.docs.filter((d) => d.name === name && (!root || d.real_path?.startsWith(root)));

describe('buildDocsOverview — 문서 행', () => {
  it('이름이 같으면 한 행, 걸린 프로젝트는 projects·locations 로 보인다 — 기준은 링크가 아닌 원본이고 맨 앞에 온다', () => {
    expect(doc('commit')).toHaveLength(1);
    const commit = doc('commit')[0];
    expect(commit.real_path).toBe(join(HUB, '.claude', 'skills', 'commit', 'SKILL.md'));
    expect([...commit.projects].sort()).toEqual(['hub', 'other', 'toy']);
    expect(commit.locations.map((l) => l.project)).toEqual(['hub', 'toy', 'other']);
    expect(commit.locations.every((l) => !l.work_copy)).toBe(true);
    expect(commit.same_file_locations).toBe(2); // hub 원본과 toy 링크 — other 는 따로 있는 파일이다
  });

  it('호출 수·불린 턴·중단을 따로 센다(같은 턴 두 번 = 턴 하나)', () => {
    expect(doc('commit', HUB)[0]).toMatchObject({ kind: 'skill', calls: 3, turns: 2, interrupts: 1, has_description: true });
  });

  it('중단 출처 시작 시각을 응답에 싣는다 — 화면은 날짜를 계산하지 않는다(5.1 K12)', () => {
    expect(overview.interrupts_since).toBe(NOW - 3 * DAY);
  });

  it('고른 기간이 전부 중단 출처 시작 전이면 중단은 0 이 아니라 null 이다(가짜 0 금지)', () => {
    const before = buildDocsOverview(db.instance, { from: NOW - 30 * DAY, to: NOW - 4 * DAY }, NOW);
    expect(before.docs.length).toBeGreaterThan(0);
    expect(before.docs.every((d) => d.interrupts === null)).toBe(true);
  });

  it('출처가 있는 기간의 실제 0 은 0 이다', () => {
    expect(doc('fresh')[0].interrupts).toBe(0);
  });

  it('기간 안에 안 불렸어도 365일 요약의 마지막 호출과 지난 날 수를 준다', () => {
    const d = doc('old-report')[0];
    expect(d.calls).toBe(0);
    expect(d.last_called_at).not.toBeNull();
    expect(d.unused_days).toBe(120);
  });
});

describe('buildDocsOverview — 헛도는 호출·정리 후보·요약', () => {
  it('등록이 지워진 이름으로 불린 호출은 ghost', () => {
    expect(overview.ghost).toEqual([expect.objectContaining({ kind: 'skill', name: 'gpt-review', calls: 1 })]);
  });

  it('90일 넘게 안 불린 문서는 정리 후보, 생긴 지 90일이 안 된 문서는 아니다', () => {
    const unused = overview.cleanup.filter((c) => c.reason === 'unused-90d').map((c) => c.name).sort();
    expect(unused).toContain('old-report');
    expect(unused).toContain('push');
    expect(unused).not.toContain('fresh');
    expect(unused).not.toContain('commit');
    expect(overview.cleanup.filter((c) => c.reason === 'ghost').map((c) => c.name)).toEqual(['gpt-review']);
  });

  it('요약 — 불림·미사용·90일 미사용·헛도는 호출, 손볼 문서는 규칙 결과를 합치기 전에는 null', () => {
    expect(overview.summary).toEqual({
      docs: 4, // commit·push·old-report·fresh
      called: 1,
      unused: 3,
      unused_90d: overview.cleanup.filter((c) => c.reason === 'unused-90d').length,
      ghost_calls: 1,
      copy_only: 0,
      needs_fix: null,
    });
  });
});

describe('같은 이름의 벌 — 작업 복사본·내용이 다른 벌·프로젝트로 좁히기', () => {
  /** 카탈로그 행 하나. 파일은 만들지 않는다 — 내용은 저장된 해시로 견준다. */
  const copy = (d: SpyglassDatabase, root: string, name: string, hash: string, opts: { source?: string; description?: string; manual?: boolean } = {}): number => {
    const { id } = d.instance.query(
      `INSERT INTO meta_documents (type, name, source, source_root, file_path, description, frontmatter_json, first_seen_at)
       VALUES ('skill', ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    ).get(name, opts.source ?? 'projectSettings', root, join(root, '.claude/skills', name, 'SKILL.md'), opts.description ?? '',
      opts.manual ? '{"disable-model-invocation":true}' : null, NOW - 200 * DAY) as { id: number };
    d.instance.run('INSERT INTO meta_document_versions (meta_document_id, content_hash, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)', [id, hash, 1, 1]);
    return id;
  };
  const HOME = homedir();
  const P = join(HOME, 'w', 'p');
  let d: SpyglassDatabase;
  const view = (project?: string) => buildDocsOverview(d.instance, { from: NOW - 30 * DAY, to: NOW, project }, NOW);
  const row = (name: string, project?: string) => view(project).docs.find((r) => r.name === name);

  beforeAll(() => {
    d = new SpyglassDatabase({ dbPath: join(TMP, 'copies.db'), autoInit: true });
    // 복사본이 먼저 등록돼 번호가 더 작다 — 그래도 기준은 원본이다.
    copy(d, join(P, 'work', '.worktrees', 'p', 'a'), 'commit', 'branch', { description: '브랜치의 커밋' });
    copy(d, P, 'commit', 'v1', { description: '커밋한다' });
    copy(d, join(P, '.claude', '.tmp', 'x', 'repo'), 'commit', 'v1');
    copy(d, join(P, '.claude', '.tmp', 'x', 'repo'), 'only-in-copy', 'z');
    copy(d, join(P, '.claude', '.tmp', 'x', 'repo'), 'draft-copy', 'z');
    copy(d, join(P, 'qa'), 'e2e', 'q');
    copy(d, join(HOME, '.dotfiles', 'dot'), 'dot-skill', 'd');
    copy(d, join(HOME, '.dotfiles', 'dot', 'qa'), 'dot-module', 'm');
    copy(d, join(HOME, '.claude'), 'mine', 'u', { source: 'userSettings' });
    // 이름이 같고 내용이 다른 두 프로젝트
    copy(d, join(HOME, 'w', 'one'), 'report', 'r1', { description: '첫째 보고서' });
    copy(d, join(HOME, 'w', 'two'), 'report', 'r2', { manual: true });
  });
  afterAll(() => d.close());

  it('작업 복사본은 세지 않고 위치에만 남긴다. 복사본에만 있는 문서는 수와 이름만 따로 준다', () => {
    const o = view();
    expect(o.docs.map((r) => r.name).sort()).toEqual(['commit', 'dot-module', 'dot-skill', 'e2e', 'mine', 'report']);
    expect(o.summary).toMatchObject({ docs: 6, called: 0, unused: 6, copy_only: 2 });
    expect(o.copy_only_docs).toEqual([{ kind: 'skill', name: 'draft-copy' }, { kind: 'skill', name: 'only-in-copy' }]);
    expect(view('two').copy_only_docs).toEqual(o.copy_only_docs);
    expect(o.cleanup.map((c) => c.name)).not.toContain('only-in-copy');
    const commit = row('commit')!;
    expect(commit.real_path).toBe(join(P, '.claude/skills/commit/SKILL.md'));
    expect(commit.has_description).toBe(true);
    expect(commit.projects).toEqual(['p']);
    expect(commit.locations.map((l) => [l.project, l.work_copy])).toEqual([['p', false], ['a', true], ['repo', true]]);
  });

  it('내용이 다른 벌 수 — 작업 복사본의 내용은 넣지 않는다', () => {
    expect(row('commit')!.content_variants).toBe(1);
    expect(row('report')!.content_variants).toBe(2);
  });

  it('프로젝트로 좁히면 그 프로젝트의 벌이 기준이다 — 번호는 그대로고 다른 위치도 남는다', () => {
    const all = row('report')!;
    const two = row('report', 'two')!;
    expect(all).toMatchObject({ real_path: join(HOME, 'w/one/.claude/skills/report/SKILL.md'), has_description: true, auto_invocable: true });
    expect(two).toMatchObject({ id: all.id, real_path: join(HOME, 'w/two/.claude/skills/report/SKILL.md'), has_description: false, auto_invocable: true }); // 놓침처럼 모든 벌로 정한다
    expect(two.locations.map((l) => l.project)).toEqual(['two', 'one']);
  });

  it('번호는 작업 복사본이 아닌 벌의 것이고 프로젝트로 좁혀도 같다 — 지워진 벌의 번호는 past_ids 에 남는다', () => {
    const idOf = (name: string, root: string) =>
      (d.instance.query('SELECT id FROM meta_documents WHERE name = ? AND source_root = ?').get(name, root) as { id: number }).id;
    const main = idOf('commit', P);
    expect([row('commit')!.id, row('commit', 'two')!.id]).toEqual([main, main]);
    const gone = copy(d, join(P, 'work', '.worktrees', 'p', 'gone'), 'commit', 'old');
    d.instance.run('UPDATE meta_documents SET deleted_at = 1 WHERE id = ?', [gone]);
    expect(row('commit')!.past_ids).toEqual([gone]);
    expect(row('report')!.past_ids).toEqual([]);
  });

  it('점 폴더는 다른 뿌리 아래 남은 경로에서만 찾는다', () => {
    const isCopy = (root: string, ...others: string[]) => makeIsWorkCopy([root, ...others], HOME)({ source: 'projectSettings', source_root: root });
    const dot = join(HOME, '.dotfiles');
    expect(isCopy(join(dot, 'p'), join(dot, 'p', 'qa'))).toBe(false);
    expect(isCopy(join(dot, 'p', 'qa'), join(dot, 'p'))).toBe(false);
    expect(isCopy(join(dot, 'p'), dot)).toBe(false);
    expect(isCopy(join(dot, 'p'), HOME, '/')).toBe(false); // 홈과 그 위는 다른 뿌리로 치지 않는다
    expect(isCopy(`${P}.worktrees/a`, P)).toBe(false); // 옆에 둔 워크트리
    expect(isCopy(join(P, 'work/.worktrees/p/a'), P)).toBe(true);
    expect(isCopy(join(P, '.claude/.tmp/x'), P)).toBe(true);
    expect(makeIsWorkCopy([HOME, P, join(P, '.claude')], HOME)({ source: 'userSettings', source_root: join(P, '.claude') })).toBe(false);
  });
});

describe('mergeDocsHealth — 규칙 기반 놓침(HR2) 응답에 추가만 한다', () => {
  const ruleData = {
    range: { from: NOW - 30 * DAY, to: NOW },
    rules: [{ doc: 'push', kind: 'skill' }],
    rule_hits: [
      { doc: 'push', kind: 'skill', called_turns: 4, direct_turns: 0, manual_turns: 25, held_turns: 1, hit_rate: 0.14, evidence: [] },
      { doc: 'commit', kind: 'skill', called_turns: 43, direct_turns: 0, manual_turns: 0, held_turns: 0, hit_rate: 1, evidence: [] },
    ],
    rule_summary: { human_turns: 500, auto_only_turns: 501, unknown_turns: 0, decoded_commands: 10 },
  };

  it('HR2 필드는 그대로 두고 docs·summary·ghost·cleanup 을 더한다', () => {
    const merged = mergeDocsHealth(ruleData, overview);
    expect(merged.rules).toBe(ruleData.rules);
    expect(merged.rule_hits).toBe(ruleData.rule_hits);
    expect(merged.rule_summary).toBe(ruleData.rule_summary);
    expect(merged.ghost).toBe(overview.ghost);
    expect(merged.cleanup).toBe(overview.cleanup);
  });

  it('놓침이 있는 규칙 문서 수가 needs_fix, 문서 행에 rule 이 붙고 놓침 많은 순으로 앞에 온다', () => {
    const merged = mergeDocsHealth(ruleData, overview);
    expect(merged.summary.needs_fix).toBe(1);
    expect(merged.docs[0].name).toBe('push');
    expect(merged.docs[0].rule).toEqual({ called_turns: 4, manual_turns: 25, held_turns: 1, hit_rate: 0.14, broad: false });
    expect(merged.docs.find((d) => d.name === 'commit')!.rule?.called_turns).toBe(43);
    expect(merged.docs.find((d) => d.name === 'old-report')!.rule).toBeNull();
  });

  it('한 단어 서명 규칙(broad)은 needs_fix·순위에서 빼고, 수는 행에 그대로 보인다', () => {
    const merged = mergeDocsHealth({
      ...ruleData,
      rule_hits: [
        ...ruleData.rule_hits,
        { doc: 'old-report', kind: 'skill', called_turns: 0, direct_turns: 0, manual_turns: 99, held_turns: 0, hit_rate: 0, evidence: [], broad: true },
      ],
    }, overview);
    expect(merged.summary.needs_fix).toBe(1); // push 만
    expect(merged.docs[0].name).toBe('push'); // 놓침 99 인 broad 규칙 문서가 앞서지 않는다
    expect(merged.docs.find((d) => d.name === 'old-report')!.rule).toMatchObject({ manual_turns: 99, broad: true });
  });

  it('작업 복사본에만 있는 문서의 놓침은 손볼 문서로 세지 않는다 — 열 수 있는 문서가 없다', () => {
    const hits = ['push', 'draft'].map((doc) => ({ ...ruleData.rule_hits[0]!, doc }));
    const merged = mergeDocsHealth({ ...ruleData, rule_hits: hits }, { ...overview, copy_only_docs: [{ kind: 'skill', name: 'draft' }] });
    expect(merged.summary.needs_fix).toBe(1);
    expect(merged.rule_hits).toBe(hits);
  });

  it('규칙 결과가 없으면(HR2 전 서버·규칙 없음) needs_fix 0, rule 은 모두 null', () => {
    const merged = mergeDocsHealth({}, overview);
    expect(merged.summary.needs_fix).toBe(0);
    expect(merged.docs.every((d) => d.rule === null)).toBe(true);
  });
});
