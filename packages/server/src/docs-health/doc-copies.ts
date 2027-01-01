/**
 * docs-health/doc-copies.ts — 같은 (종류, 이름)으로 등록된 여러 행(벌)을 한 문서로 볼 때의 공통 규칙.
 *
 *  - 작업 복사본: 프로젝트 문서의 뿌리가 카탈로그의 다른 뿌리 안에 있고, 그 뿌리 아래 **남은 경로**에 점으로 시작하는 폴더가
 *    있으면(`.worktrees/…`, `.claude/.tmp/…`) 복사본이다. 전체 경로로 보면 ~/.dotfiles 에 둔 프로젝트가 모두 빠진다.
 *    홈 폴더(와 그 위)는 「다른 뿌리」로 치지 않는다 — 홈이 뿌리로 등록되면 같은 일이 생긴다.
 *  - 기준 벌: 설명·자동 호출 여부·경로·고친 이력을 어느 벌에서 읽을지. 개요·규칙 놓침·판정 후보·상세 조회·세션 놓침이 같은 식을 쓴다.
 *  - 규칙 뿌리: 규칙 문장을 읽을 곳. 작업 복사본은 빼고, 프로젝트로 좁히면 그 프로젝트와 사용자 공용만.
 *
 * 호출: overview.ts, doc-effect.ts, doc-projects.ts, hit-rate/{service,miss-service,session-misses}.ts, routes/docs-health-cases.ts.
 */
import type { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, relative, sep } from 'node:path';
import { getMatchDocName, listMatchDocs, listRuleRoots, resolveProjectNames, type MatchDocRow } from '@spyglass/storage';
import { makeRealpathOf } from '../routes/meta-docs';

export interface DocCopy {
  id: number | null;
  source: string | null;
  source_root: string | null;
  file_path: string | null;
}

/** parent 아래 남은 경로. 안에 있지 않으면(같은 폴더 포함) null. */
function pathInside(parent: string, path: string): string | null {
  const rest = relative(parent, path);
  return rest === '' || rest === '..' || rest.startsWith(`..${sep}`) || isAbsolute(rest) ? null : rest;
}

/** 뿌리 목록으로 작업 복사본 판정을 만든다. */
export function makeIsWorkCopy(roots: Iterable<string>, home: string = homedir()): (copy: Pick<DocCopy, 'source' | 'source_root'>) => boolean {
  const parents = [...new Set(roots)].filter((r) => r !== home && pathInside(r, home) === null);
  const known = new Map<string, boolean>();
  return ({ source, source_root: root }) => {
    if (source !== 'projectSettings' || root == null) return false;
    let copy = known.get(root);
    if (copy === undefined) {
      copy = parents.some((p) => pathInside(p, root)?.split(sep).some((dir) => dir.startsWith('.')) ?? false);
      known.set(root, copy);
    }
    return copy;
  };
}

export interface DocCopyRules {
  isWorkCopy: (copy: Pick<DocCopy, 'source' | 'source_root'>) => boolean;
  /**
   * 기준 벌. 순서: 작업 복사본이 아닌 것 → 뿌리 폴더가 있는 것 → (프로젝트로 좁혔으면) 그 프로젝트 것, 사용자 공용, 다른 프로젝트 것
   * → 링크가 아닌 원본 파일 → 먼저 등록된 것.
   */
  definitionOf: <T extends DocCopy>(copies: readonly T[]) => T;
  /** 문서의 번호를 주는 벌 — 기준 벌과 같은 순서지만 프로젝트를 보지 않아, 어느 프로젝트로 좁혀도 번호가 같다. */
  representativeOf: <T extends DocCopy>(copies: readonly T[]) => T;
}

export function docCopyRules(db: Database, project?: string | null, realpathOf: (p: string) => string = makeRealpathOf()): DocCopyRules {
  const isWorkCopy = makeIsWorkCopy(listRuleRoots(db).map((r) => r.root));
  const names = project ? new Set(resolveProjectNames(db, project)) : null;
  const exists = new Map<string, boolean>();
  const rootMissing = (root: string | null): boolean => {
    if (root == null) return false;
    if (!exists.has(root)) exists.set(root, existsSync(root));
    return !exists.get(root)!;
  };
  const scope = (c: DocCopy): number => {
    if (!names) return 0;
    if (c.source !== 'projectSettings') return 1;
    return c.source_root != null && names.has(basename(c.source_root)) ? 0 : 2;
  };
  const isLink = (c: DocCopy): boolean => c.file_path != null && realpathOf(c.file_path) !== c.file_path;
  const first = <T extends DocCopy>(copies: readonly T[], scopeOf: (c: DocCopy) => number): T =>
    copies
      .map((copy) => ({ copy, rank: [Number(isWorkCopy(copy)), Number(rootMissing(copy.source_root)), scopeOf(copy), Number(isLink(copy)), copy.id ?? Infinity] }))
      .reduce((best, c) => {
        const i = c.rank.findIndex((v, k) => v !== best.rank[k]);
        return i >= 0 && c.rank[i]! < best.rank[i]! ? c : best;
      }).copy;
  return {
    isWorkCopy,
    definitionOf: (copies) => first(copies, scope),
    representativeOf: (copies) => first(copies, () => 0),
  };
}

/** 같은 (종류, 이름)의 등록 행 전부. */
export function copiesOf(db: Database, doc: Pick<MatchDocRow, 'kind' | 'name'>): MatchDocRow[] {
  return listMatchDocs(db).filter((d) => d.kind === doc.kind && d.name === doc.name);
}

/** 규칙 문장을 읽을 뿌리 — 작업 복사본은 빼고, 프로젝트로 좁히면 그 프로젝트와 사용자 공용만. */
export function docRuleRoots(db: Database, project?: string | null): ReturnType<typeof listRuleRoots> {
  const roots = listRuleRoots(db);
  const isWorkCopy = makeIsWorkCopy(roots.map((r) => r.root));
  const names = project ? new Set(resolveProjectNames(db, project)) : null;
  return roots.filter(({ source, root }) => source === 'userSettings' || (!isWorkCopy({ source, source_root: root }) && (!names || names.has(basename(root)))));
}

/**
 * 자동 호출 대상이 아닌(`disable-model-invocation: true`) 문서 이름인가 — 놓침을 세지 않는다(5.1 기획 K2).
 * 규칙은 스킬 이름으로 걸리므로 그 이름의 스킬 기준 벌로 본다. 스킬이 없으면 같은 이름의 다른 문서로 본다. 등록이 없으면 아니다.
 */
export function manualOnlyOf(db: Database, project?: string | null): (name: string) => boolean {
  const { definitionOf } = docCopyRules(db, project);
  const docs = listMatchDocs(db);
  const known = new Map<string, boolean>();
  return (name) => {
    let manual = known.get(name);
    if (manual === undefined) {
      const named = docs.filter((d) => d.name === name);
      const skills = named.filter((d) => d.kind === 'skill');
      manual = named.length > 0 && !definitionOf(skills.length > 0 ? skills : named).auto_invocable;
      known.set(name, manual);
    }
    return manual;
  };
}

/** 주소의 문서 번호 → 같은 문서의 살아 있는 벌. 접혀 안 보이거나 지워진 벌의 번호여도 된다. 모르는 번호면 빈 목록. */
export function copiesOfId(db: Database, id: number): MatchDocRow[] {
  const doc = getMatchDocName(db, id);
  return doc ? copiesOf(db, doc) : [];
}

/** 주소의 문서 번호 → 기준 벌. 살아 있는 벌이 없으면 null. */
export function resolveDoc(db: Database, id: number, project?: string | null): MatchDocRow | null {
  const copies = copiesOfId(db, id);
  return copies.length > 0 ? docCopyRules(db, project).definitionOf(copies) : null;
}

/** 문서 행 id → 마지막으로 본 내용 해시. 동기화가 저장해 둔 값이라 파일을 읽지 않는다. */
export function latestContentHashes(db: Database): Map<number, string> {
  const rows = db.query(
    `SELECT v.meta_document_id AS id, v.content_hash AS hash
       FROM meta_document_versions v JOIN meta_documents d ON d.id = v.meta_document_id
      WHERE d.deleted_at IS NULL
      ORDER BY v.first_seen_at, v.id`,
  ).all() as Array<{ id: number; hash: string }>;
  return new Map(rows.map((r) => [r.id, r.hash]));
}
