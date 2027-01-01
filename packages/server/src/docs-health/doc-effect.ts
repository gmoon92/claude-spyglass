/**
 * docs-health/doc-effect.ts — 고친 뒤 효과(HR6, 기획 hitrate-plan 6절·K6) 계산
 *
 * 규칙(K6):
 *  - 고친 날(changed_at) = 내용 이력(079)의 최신 버전 first_seen_at. 버전이 하나뿐이면 고친 적이 없다(첫 행은 처음 본 날).
 *  - 창 = 고친 날 전 14일 [changed-14d, changed) · 후 14일 [changed, changed+14d). 같은 프로젝트 사람 턴만 센다.
 *  - 상태: 후 창이 아직 안 끝났으면 waiting(days_left) → 전 창 시작이 원본 보존 경계 앞이면 trimmed(사람 턴 원천이 정리됨)
 *    → 양쪽 다 사람 턴 20 이상이면 ready, 아니면 short(n = 적은 쪽). 숫자(miss)는 ready 일 때만 준다(가짜 숫자 금지).
 *  - 같은 이름 문서가 프로젝트마다 다른 파일일 수 있다. 턴 요약(080)의 doc 은 이름이라, 문서의 프로젝트(링크로 같은 파일을
 *    쓰는 사본들의 프로젝트)로만 센다. 사용자 문서(프로젝트 없음)는 모든 프로젝트에 걸리므로 요청 프로젝트를 따른다.
 *
 * 숫자 원천과 한계:
 *  - 사람 턴: requests.prompt_origin = 'human'(078). 원본 보존(기본 30일) 안에서만 셀 수 있어 trimmed 가 있다.
 *  - 놓침(miss): 턴 요약의 규칙 놓침(manual)만. 다시 부름(recall)은 요약에 없어 아직 넣지 않는다.
 *    턴 요약은 유지보수(원본 정리 앞) 때 찍히므로 마지막 스냅숏 뒤 턴은 다음 스냅숏까지 0 으로 보인다 —
 *    ready 는 후 창이 끝난 뒤라 대개 이미 찍혀 있다.
 *  - 판정 히트율·후보 수: 저장된 원천이 없어 null(웹은 양쪽이 다 null 이면 그 줄을 뺀다).
 *
 * 호출: routes/docs-health-cases.ts GET /api/docs-health/docs/:docId/effect → buildDocEffect.
 */
import { basename } from 'node:path';
import type { Database } from 'bun:sqlite';
import {
  countDocTurnVerdicts,
  countHumanTurnsByProject,
  getRetentionCutoffTs,
  listDocCopies,
  listDocVersionChanges,
  listMetaDocumentVersions,
  resolveProjectNames,
  type DocEffectRange,
  type MatchDocRow,
} from '@spyglass/storage';
import { makeRealpathOf } from '../routes/meta-docs';

const DAY_MS = 24 * 60 * 60 * 1000;
export const EFFECT_WINDOW_DAYS = 14;
export const EFFECT_MIN_TURNS = 20;
/** 같은 기간에 바뀐 다른 문서 — 화면 경고에 보이는 최대 수. */
const OTHER_CHANGED_MAX = 5;

export type EffectStatus = 'ready' | 'short' | 'waiting' | 'trimmed';

export interface EffectSide {
  human_turns: number;
  miss: number | null;
  judged_rate: number | null;
  candidates_per_100: number | null;
}

export interface DocEffectData {
  status: EffectStatus;
  changed_at: number;
  window_days: number;
  min_turns: number;
  days_left: number | null;
  n: number | null;
  project: string | null;
  before: EffectSide;
  after: EffectSide;
  held: number;
  same_doc_changes: number;
  other_changed_docs: number;
  other_changed: Array<{ kind: string; name: string }>;
}

/** 고친 적 없는 문서 — 웹은 changed_at 이 null 이면 ready + null(칸 숨김)로 읽는다. */
export interface NeverChanged {
  changed_at: null;
}

/**
 * 문서가 걸리는 프로젝트(대표 이름). 링크로 같은 실제 파일을 쓰는 사본들의 source_root 폴더 이름이다.
 * 빈 배열 = 사용자·플러그인 문서처럼 프로젝트 없이 어디서나 걸리는 문서.
 * 이름만 같은 다른 파일(다른 프로젝트의 따로 만든 문서)은 넣지 않는다.
 */
export function docProjectsOf(db: Database, doc: MatchDocRow): string[] {
  const copies = listDocCopies(db, doc.kind, doc.name);
  const self = copies.find((c) => c.id === doc.id);
  if (!self || self.source_root == null) return [];
  const realpathOf = makeRealpathOf();
  const real = self.file_path != null ? realpathOf(self.file_path) : null;
  const same = real == null ? [self] : copies.filter((c) => c.file_path != null && realpathOf(c.file_path) === real);
  const projects = same
    .map((c) => (c.source_root != null ? canonicalProject(db, basename(c.source_root)) : null))
    .filter((p): p is string => p != null);
  return [...new Set(projects)].sort();
}

export function canonicalProject(db: Database, name: string): string {
  return resolveProjectNames(db, name)[0] ?? name;
}

/** @param doc 기준 벌(doc-copies resolveDoc) — 고친 이력은 벌마다 따로 저장된다. */
export function buildDocEffect(
  db: Database,
  doc: MatchDocRow,
  requested: string | null,
  now: number = Date.now(),
): DocEffectData | NeverChanged {
  const versions = listMetaDocumentVersions(db, doc.id);
  if (versions.length < 2) return { changed_at: null };
  const changedAt = versions[versions.length - 1]!.first_seen_at;
  const windowMs = EFFECT_WINDOW_DAYS * DAY_MS;
  const before: DocEffectRange = { fromTs: changedAt - windowMs, toTs: changedAt };
  const after: DocEffectRange = { fromTs: changedAt, toTs: changedAt + windowMs };

  const humanBefore = countHumanTurnsByProject(db, before);
  const humanAfter = countHumanTurnsByProject(db, after);
  const project = pickProject(db, docProjectsOf(db, doc), requested, humanBefore, humanAfter);
  const turnsBefore = project ? (humanBefore.get(project) ?? 0) : 0;
  const turnsAfter = project ? (humanAfter.get(project) ?? 0) : 0;

  const status: EffectStatus =
    now < after.toTs ? 'waiting'
      : before.fromTs < getRetentionCutoffTs(now) ? 'trimmed'
        : Math.min(turnsBefore, turnsAfter) < EFFECT_MIN_TURNS ? 'short'
          : 'ready';
  const ready = status === 'ready';
  const verdictsBefore = verdictsOf(db, doc, before, project);
  const verdictsAfter = verdictsOf(db, doc, after, project);
  const side = (turns: number, v: Map<string, number>): EffectSide => ({
    human_turns: turns,
    miss: ready ? (v.get('manual') ?? 0) : null,
    judged_rate: null,
    candidates_per_100: null,
  });

  const changes = listDocVersionChanges(db, { fromTs: before.fromTs, toTs: after.toTs });
  const sameDoc = changes.filter((c) => c.meta_document_id === doc.id && c.changed_at !== changedAt).length;
  const others = new Map<string, { kind: string; name: string }>();
  for (const c of changes) {
    if (c.kind === doc.kind && c.name === doc.name) continue; // 이 문서와 링크 사본
    // 다른 프로젝트 문서는 이 프로젝트 턴에 걸리지 않는다 — 사용자 문서(뿌리 없음)·이 프로젝트 문서만.
    const scope = c.source_root != null && c.source === 'projectSettings' ? canonicalProject(db, basename(c.source_root)) : null;
    if (scope != null && scope !== project) continue;
    others.set(`${c.kind}\u0000${c.name}`, { kind: c.kind, name: c.name });
  }

  return {
    status,
    changed_at: changedAt,
    window_days: EFFECT_WINDOW_DAYS,
    min_turns: EFFECT_MIN_TURNS,
    days_left: status === 'waiting' ? Math.ceil((after.toTs - now) / DAY_MS) : null,
    n: status === 'short' ? Math.min(turnsBefore, turnsAfter) : null,
    project,
    before: side(turnsBefore, verdictsBefore),
    after: side(turnsAfter, verdictsAfter),
    held: (verdictsBefore.get('held') ?? 0) + (verdictsAfter.get('held') ?? 0),
    same_doc_changes: sameDoc,
    other_changed_docs: others.size,
    other_changed: [...others.values()].slice(0, OTHER_CHANGED_MAX),
  };
}

/**
 * 비교 프로젝트 — 프로젝트 문서는 그 문서의 프로젝트 안에서만 고른다(요청이 그중 하나면 그것).
 * 사용자 문서는 요청 프로젝트, 없으면 전후 사람 턴이 가장 많은 프로젝트. 사람 턴이 어디에도 없으면 문서 프로젝트 첫째(없으면 null).
 */
function pickProject(
  db: Database,
  docProjects: string[],
  requested: string | null,
  humanBefore: Map<string, number>,
  humanAfter: Map<string, number>,
): string | null {
  const want = requested ? canonicalProject(db, requested) : null;
  if (want && (docProjects.length === 0 || docProjects.includes(want))) return want;
  const pool = docProjects.length > 0 ? docProjects : [...new Set([...humanBefore.keys(), ...humanAfter.keys()])];
  const total = (p: string): number => (humanBefore.get(p) ?? 0) + (humanAfter.get(p) ?? 0);
  const best = [...pool].sort((a, b) => total(b) - total(a) || (a < b ? -1 : 1))[0];
  return best ?? null;
}

function verdictsOf(db: Database, doc: MatchDocRow, range: DocEffectRange, project: string | null): Map<string, number> {
  const out = new Map<string, number>();
  if (!project) return out;
  for (const r of countDocTurnVerdicts(db, { ...range, kind: doc.kind, name: doc.name })) {
    if (r.project === project) out.set(r.verdict, (out.get(r.verdict) ?? 0) + r.n);
  }
  return out;
}
