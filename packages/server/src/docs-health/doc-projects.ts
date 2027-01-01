/**
 * docs-health/doc-projects.ts — 프로젝트 비교(HR5, 기획 hitrate-plan 4절) 계산
 *
 * 행 = 이 문서를 쓰는 프로젝트. 프로젝트 문서는 같은 (종류, 이름)이 등록된 프로젝트(작업 복사본 제외 — 개요의 projects 와 같다),
 * 사용자 공용 벌이 있는 문서는 어디서나 걸리므로 기간 안에 이 문서를 부르거나 놓친 프로젝트.
 * 칸(웹 ProjectCompareRow):
 *  - called: 기간 안 그 프로젝트에서 이 문서를 부른 턴(개요 turns 와 같은 원천 — getMetaDocTurnStats).
 *  - rule_miss: 턴 요약(080)의 규칙 놓침(manual). recall_miss: 다시 부름은 저장 원천이 없어 0.
 *  - judged_miss: 판정 "맞음"(083 countJudgedMisses). human_turns: 사람 턴(078 prompt_origin).
 *  - has_rule: 그 프로젝트에 걸리는 규칙(그 저장소 규칙 또는 사용자 전역 규칙)이 이 문서에 있나. 찾지 못했는데 그 저장소나
 *    사용자 전역 규칙 파일을 다 읽지 못했으면 null(모름) — 「없음」 이라고 하지 않는다.
 * 프로젝트 필터를 주면 그 프로젝트 행만 준다. 순서는 사람 턴 많은 순, 같으면 이름순.
 *
 * 호출: routes/docs-health-cases.ts GET /api/docs-health/docs/:docId/projects → getDocProjectsState(5초 메모·계산 상태)
 *   → 문서 건강 Worker(compute-worker.ts) → buildDocProjects. 규칙 파일을 모두 열고 프로젝트마다 표를 읽어 메인 스레드에서 하지 않는다.
 */
import { basename } from 'node:path';
import type { Database } from 'bun:sqlite';
import {
  countDocTurnVerdicts,
  countHumanTurnsByProject,
  countJudgedMisses,
  docKey,
  getMetaDocTurnStats,
  type MatchDocRow,
} from '@spyglass/storage';
import { collectRules } from '../hit-rate/service';
import { copiesOf, docCopyRules } from './doc-copies';
import { canonicalProject } from './doc-effect';
import { createWorkerMemo, type WorkerState } from './worker-memo';

export interface ProjectCompareRow {
  project: string;
  called: number;
  rule_miss: number;
  recall_miss: number;
  judged_miss: number;
  human_turns: number;
  has_rule: boolean | null;
}

export interface DocProjectsData {
  rows: ProjectCompareRow[];
}

const memo = createWorkerMemo<DocProjectsData>('doc-projects', (d) => d.rows.some((r) => r.has_rule === null));

/** 라우트용 상태(worker-memo). rangeKey 는 요청 매개변수 그대로(routes/docs-health cacheKeyOf) — 기본 기간은 to 가 매번 다르다. */
export function getDocProjectsState(
  docId: number,
  rangeKey: string,
  range: { from: number; to: number; project?: string },
  now: number = Date.now(),
): WorkerState<DocProjectsData> {
  return memo.get(`${docId}|${rangeKey}`, (runner) => runner.docProjects?.(docId, range, now), now);
}

/** 메모를 비운다 — 판정을 저장·삭제하면 judged_miss 가 바로 바뀌어야 한다(routes/docs-health-verdicts). */
export function clearDocProjectsMemo(): void {
  memo.clear();
}

/** 문서 하나의 프로젝트 비교를 계산한다 — 운영에서는 문서 건강 Worker 안에서만 돈다. */
export function buildDocProjects(
  db: Database,
  doc: MatchDocRow,
  range: { from: number; to: number; project?: string },
): DocProjectsData {
  const span = { fromTs: range.from, toTs: range.to };
  const human = countHumanTurnsByProject(db, span);
  const misses = new Map<string, number>();
  for (const v of countDocTurnVerdicts(db, { ...span, kind: doc.kind, name: doc.name })) {
    if (v.verdict === 'manual') misses.set(v.project, (misses.get(v.project) ?? 0) + v.n);
  }
  const calledIn = (project: string): number =>
    getMetaDocTurnStats(db, { fromTs: range.from, toTs: range.to, project }).get(docKey(doc.kind, doc.name))?.turns ?? 0;

  const { isWorkCopy } = docCopyRules(db);
  const all = copiesOf(db, doc);
  const own = all.filter((c) => !isWorkCopy(c));
  const copies = own.length > 0 ? own : all;
  const global = copies.some((c) => c.source !== 'projectSettings' || c.source_root == null);
  const docProjects = global ? [] : [...new Set(copies.map((c) => canonicalProject(db, basename(c.source_root!))))];
  const want = range.project ? canonicalProject(db, range.project) : null;
  // 사용자 문서는 사람 턴이 있던 프로젝트 중 이 문서를 부르거나 놓친 곳만(아래에서 거른다).
  let projects = global ? [...human.keys()] : docProjects;
  if (want) projects = global || docProjects.includes(want) ? [want] : [];

  const collected = doc.kind === 'skill' ? collectRules(db) : null;
  const appliesTo = (root: string | null, project: string): boolean => root === null || canonicalProject(db, basename(root)) === project;
  const ruleRoots = (collected?.rules ?? []).filter((r) => r.doc === doc.name).map((r) => r.repo_root);
  const unreadRoots = [...(collected?.unread_roots ?? [])];
  const hasRule = (project: string): boolean | null =>
    ruleRoots.some((r) => appliesTo(r, project)) || (unreadRoots.some((r) => appliesTo(r, project)) ? null : false);
  const rows = projects.map((project): ProjectCompareRow => ({
    project,
    called: calledIn(project),
    rule_miss: misses.get(project) ?? 0,
    recall_miss: 0,
    judged_miss: countJudgedMisses(db, { ...span, project }).get(`${doc.kind}:${doc.name}`) ?? 0,
    human_turns: human.get(project) ?? 0,
    has_rule: hasRule(project),
  }));
  const used = global && !want ? rows.filter((r) => r.called + r.rule_miss + r.judged_miss > 0) : rows;
  return { rows: used.sort((a, b) => b.human_turns - a.human_turns || (a.project < b.project ? -1 : 1)) };
}
