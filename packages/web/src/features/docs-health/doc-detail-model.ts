/**
 * features/docs-health/doc-detail-model.ts — 문서 건강 상세의 주소와 화면 모델(5.0, 시안 docs-health-detail)
 *
 * 책임:
 *  - 주소가 출처다(ADR-417 ADR-001): 상세 주소는 /docs/:docId, docId = 문서 건강 개요 행 id(overview.docs[].id,
 *    카탈로그 행 id). 새로 고침해도 같은 상세가 열리고, 닫으면 /docs 로 간다(호출처 몫).
 *    /docs/tools([도구] 탭 자리)처럼 숫자가 아닌 하위 경로는 상세가 아니다.
 *  - buildDocDetail: 문서 행 하나에 그 문서의 규칙·규칙 결과를 붙이고 판정 값(비율·손볼 문서·넓은 규칙·자동 호출
 *    대상 아님)을 정한다. 판정 자체(놓침·보류·broad·auto_invocable)는 서버 몫이고 여기서는 고르기만 한다.
 *
 * 규칙과 문서를 잇는 키: 서버 규칙(rules·rule_hits)은 문서 이름(doc)으로 온다(hit-rate/rules HitRule — 규칙은 스킬만).
 *   그래서 이름이 같고 종류가 스킬인 문서 행에만 붙인다.
 *
 * 의존성: lib/docs-health-api(타입·ruleRatio). 화면과 무관한 순수 함수.
 * 호출 흐름: 문서 건강 본 화면(웹 조수, 행 클릭 → navigate(docDetailPath(id))) → DocsHealthDetail(docId) → buildDocDetail
 */
import { distinctRules, docRowsById, ruleRatio, type DocHealthRow, type DocsHealth, type DocsHealthRule, type RuleHit, type RuleRatio } from '../../lib/docs-health-api';

/** 문서 건강 주소(app-mode-route ROUTE_PATHS.metadocs 와 같다). */
const DOCS_BASE = '/docs';
const DETAIL_PATH_RE = /^\/docs\/(\d+)\/?$/;

/** 상세 주소 — 예: /docs/11 */
export function docDetailPath(id: number): string {
  return `${DOCS_BASE}/${id}`;
}

/** 주소가 상세면 그 문서 id, 아니면 null(/docs·/docs/tools·숫자 아님). */
export function docIdFromPath(pathname: string): number | null {
  const m = DETAIL_PATH_RE.exec(pathname);
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isSafeInteger(id) ? id : null;
}

export interface DocDetailModel {
  row: DocHealthRow;
  /** 이 문서의 "스킬로만" 규칙 문장들(없으면 빈 배열 — 규칙 없는 문서). */
  rules: DocsHealthRule[];
  /** 규칙 기반 판정(없으면 null). */
  hit: RuleHit | null;
  /** 히트율을 % 로 보일지 '사례 n/10' 으로 보일지(기획 K5). */
  ratio: RuleRatio;
  /** 서명이 한 단어인 넓은 규칙 — 손볼 순위에서 빠진다(K9). */
  broad: boolean;
  /** 모델이 스스로 부르지 않는 문서(K2) — 놓침을 세지 않는다. */
  noAuto: boolean;
  /** 손볼 문서 — 놓친 턴이 있고, 넓은 규칙이 아니고, 자동 호출 대상인 규칙 문서. */
  needsFix: boolean;
  /** 「같은 파일 N곳」 으로 보일 위치 수 — 작업 복사본은 빼고, 내용이 다른 벌이 있으면 같은 파일이 아니라 1. */
  mergedLocations: number;
  /** 놓침을 이 저장소들 안 명령만 셀 때 그 저장소(규칙 repo_root). 모든 저장소면(전역 규칙이 하나라도 있으면) 빈 배열. */
  repoRoots: string[];
}

/** 문서 id → 상세 모델. 개요가 없거나(서버가 아직 주지 않음) 그 id 가 없으면 null. */
export function buildDocDetail(data: DocsHealth, docId: number): DocDetailModel | null {
  const row = data.overview ? docRowsById(data.overview.docs).get(docId) : undefined;
  if (!row) return null;
  const isSkill = row.kind === 'skill';
  const allRules = isSkill ? data.rules.filter((r) => r.doc === row.name) : [];
  const rules = distinctRules(allRules);
  const roots = allRules.map((r) => r.repo_root);
  const hit = isSkill ? data.rule_hits.find((h) => h.doc === row.name) ?? null : null;
  const broad = (hit?.broad ?? false) || (rules.length > 0 && rules.every((r) => r.broad));
  const noAuto = row.auto_invocable === false || hit?.auto_invocable === false;
  return {
    row,
    rules,
    hit,
    ratio: ruleRatio(hit),
    broad,
    noAuto,
    needsFix: !!hit && hit.manual_turns > 0 && !broad && !noAuto,
    mergedLocations: (row.content_variants ?? 1) > 1 ? 1 : row.locations.filter((l) => !l.work_copy).length,
    repoRoots: roots.includes(null) ? [] : [...new Set(roots.filter((r): r is string => !!r))],
  };
}
