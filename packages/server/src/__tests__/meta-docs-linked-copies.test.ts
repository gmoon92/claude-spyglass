/**
 * meta-docs-linked-copies.test.ts — 링크로 같은 파일을 가리키는 메타 문서가 두 번 집계되지 않는지.
 *
 * 재현(운영 조건): 프로젝트 B 의 `.claude/skills` 가 프로젝트 A(허브)의 `.claude/skills` 를 가리키는
 * 심볼릭 링크다. 동기화는 프로젝트 root 마다 스캔·저장하므로 같은 SKILL.md 가 source_root 별로 두 행이
 * 되고, GET /api/meta-docs 가 실제 파일 1개를 2행으로 돌려줬다(허브 실측: 실제 70개 → 140행).
 *
 * 기대:
 *  - 기본 응답: 같은 type·name·실제 파일이면 1행. 보이는 프로젝트는 source_roots·sources 로 남는다.
 *  - 이름만 같은 서로 다른 파일은 따로 남는다.
 *  - source_root 로 좁히면(프로젝트별 카탈로그) 그 프로젝트의 행이 그대로 나온다.
 *  - group=name 의 대표 경로는 링크 쪽이 아니라 원본 파일 쪽이다.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, upsertMetaDocument } from '@spyglass/storage';
import { scanRoot } from '@spyglass/meta-docs';
import { apiRouter } from '../api';
import { makeRealpathOf } from '../routes/meta-docs';
import { unpackSources } from '../../../types/src/packed-strings';

let TMP: string;
let HUB: string;
let TOY: string;
let OTHER: string;
let db: SpyglassDatabase;

function skill(root: string, name: string, description: string): void {
  const dir = join(root, '.claude', 'skills', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\nbody\n`);
}

function syncRoot(root: string, seenAt: number): void {
  for (const c of scanRoot(root, 'projectSettings', root)) {
    upsertMetaDocument(db.instance, { ...c, seen_at: seenAt });
  }
}

type Row = { name: string; source_root: string | null; file_path: string | null; source_roots?: string[]; sources?: unknown[] };
async function list(query = ''): Promise<Row[]> {
  const res = await apiRouter(new Request(`http://x/api/meta-docs${query}`), db.instance);
  expect(res!.status).toBe(200);
  return ((await res!.json()) as { data: Row[] }).data;
}

beforeAll(() => {
  TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-linked-')));
  HUB = join(TMP, 'hub');
  TOY = join(TMP, 'toy');
  OTHER = join(TMP, 'other');
  skill(HUB, 'commit', '허브 커밋');
  skill(HUB, 'push', '허브 푸시');
  // toy 는 허브의 skills 폴더를 통째로 링크해 쓴다(운영에서 본 모양).
  mkdirSync(join(TOY, '.claude'), { recursive: true });
  symlinkSync(join(HUB, '.claude', 'skills'), join(TOY, '.claude', 'skills'));
  // other 는 이름만 같은 자기 commit 스킬을 따로 갖는다.
  skill(OTHER, 'commit', '다른 프로젝트의 커밋');

  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  // toy 를 먼저 동기화한다 — 행 순서가 링크 쪽이 먼저여도 대표가 원본이 되는지 본다.
  syncRoot(TOY, 1);
  syncRoot(HUB, 2);
  syncRoot(OTHER, 3);
});

afterAll(() => {
  try { db.close(); } catch {}
  rmSync(TMP, { recursive: true, force: true });
});

describe('GET /api/meta-docs — 링크로 같은 파일을 가리키는 행', () => {
  it('같은 실제 파일은 1행, 보이는 프로젝트는 source_roots 로 남는다', async () => {
    const rows = (await list()).filter((r) => r.source_root !== null);
    const hubCommit = rows.filter((r) => r.name === 'commit' && r.source_roots?.includes(HUB));
    expect(hubCommit).toHaveLength(1);
    expect(hubCommit[0].file_path).toBe(join(HUB, '.claude', 'skills', 'commit', 'SKILL.md'));
    expect([...hubCommit[0].source_roots!].sort()).toEqual([HUB, TOY].sort());
    expect(hubCommit[0].sources).toHaveLength(2);
    expect(rows.filter((r) => r.name === 'push')).toHaveLength(1);
  });

  it('이름만 같은 다른 파일은 따로 남는다', async () => {
    const commits = (await list()).filter((r) => r.name === 'commit');
    expect(commits).toHaveLength(2);
    expect(commits.map((r) => r.source_root).sort()).toEqual([HUB, OTHER].sort());
  });

  it('source_root 로 좁히면 그 프로젝트의 행이 그대로 나온다(프로젝트별 카탈로그)', async () => {
    const toyRows = await list(`?source_root=${encodeURIComponent(TOY)}`);
    expect(toyRows.map((r) => r.name).sort()).toEqual(['commit', 'push']);
    expect(toyRows.every((r) => r.source_root === TOY)).toBe(true);
  });

  it('group=name 의 대표 경로는 원본 파일 쪽', async () => {
    const res = await apiRouter(new Request('http://x/api/meta-docs?group=name'), db.instance);
    const data = ((await res!.json()) as { data: Row[] }).data;
    const push = data.find((r) => r.name === 'push')!;
    expect(push.source_root).toBe(HUB);
    expect(push.file_path).toBe(join(HUB, '.claude', 'skills', 'push', 'SKILL.md'));
  });

  it('shape=packed 를 풀면 기본 모양과 같다 — 화면이 안 쓰는 source_roots·위치별 source_root_exists 만 빠진다', async () => {
    type Loc = Record<string, unknown> & { source_root_exists: unknown };
    const full = (await list('?group=name')) as Array<Row & { sources: Loc[] }>;
    const res = await apiRouter(new Request('http://x/api/meta-docs?group=name&shape=packed'), db.instance);
    const body = (await res!.json()) as { data: Array<Row & { sources: never[] }>; meta: { total: number; strings: string[] } };
    expect(full.some((r) => r.sources.length > 1)).toBe(true);
    expect(body.meta.total).toBe(full.length);
    expect(body.data.map((r) => ({ ...r, sources: unpackSources(body.meta.strings, r.sources) })) as unknown).toEqual(
      full.map(({ source_roots: _roots, ...r }) => ({ ...r, sources: r.sources.map(({ source_root_exists: _e, ...s }) => s) })),
    );
  });
});

describe('makeRealpathOf', () => {
  it('폴더 링크·상대 링크·이어진 링크를 realpathSync 와 같게 푼다', () => {
    const file = join(HUB, '.claude', 'skills', 'commit', 'SKILL.md');
    symlinkSync(join('..', 'hub', '.claude', 'skills', 'commit', 'SKILL.md'), join(OTHER, 'relative.md'));
    symlinkSync(join(OTHER, 'relative.md'), join(OTHER, 'chained.md'));
    const realpathOf = makeRealpathOf();
    for (const p of [file, join(TOY, '.claude', 'skills', 'commit', 'SKILL.md'), join(OTHER, 'relative.md'), join(OTHER, 'chained.md')]) {
      expect(realpathOf(p)).toBe(file);
      expect(realpathOf(p)).toBe(realpathSync(p));
    }
  });

  it('없는 파일과 제자리를 도는 링크는 받은 경로 그대로', () => {
    symlinkSync(join(OTHER, 'loop-b'), join(OTHER, 'loop-a'));
    symlinkSync(join(OTHER, 'loop-a'), join(OTHER, 'loop-b'));
    const realpathOf = makeRealpathOf();
    for (const p of [join(HUB, 'none', 'SKILL.md'), join(OTHER, 'loop-a')]) expect(realpathOf(p)).toBe(p);
  });
});
