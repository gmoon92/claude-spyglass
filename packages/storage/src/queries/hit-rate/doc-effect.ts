/**
 * queries/hit-rate/doc-effect.ts — 고친 뒤 효과(HR6)·프로젝트 비교(HR5) 읽기
 *
 * 원천:
 *  - 고친 기록: meta_document_versions(079). 문서마다 첫 행은 "처음 본 날" 이라 고친 기록에서 뺀다.
 *  - 사람 턴: requests.prompt_origin(078 — 훅이 같은 분류기로 매긴 값). 'human' 만 센다. 미분류(NULL)·모름은 세지 않는다
 *    (보수적으로 표본을 덜 세는 쪽 — 모자라면 화면은 '표본 부족' 이다).
 *  - 문서 판정: turn_hit_summary(080). doc 은 문서 id 가 아니라 이름이라, 세션 → 프로젝트로 나눠 같은 이름 다른 파일을 가른다.
 * 프로젝트 이름은 별칭을 대표 이름으로 합친다(canonicalProjectNameExpr).
 *
 * 호출: server docs-health/doc-effect.ts (GET /api/docs-health/docs/:docId/effect·projects).
 */
import type { Database } from 'bun:sqlite';
import { canonicalProjectNameExpr } from '../project-alias';
import type { TurnHitSummaryRow } from './turn-summary';

/** [fromTs, toTs) — 고친 날이 두 창의 경계라 끝을 열어 둔다. */
export interface DocEffectRange {
  fromTs: number;
  toTs: number;
}

/** 기간 안 프로젝트별 사람 턴 수(대표 이름 → 수). 프로젝트 없는 세션은 뺀다. */
export function countHumanTurnsByProject(db: Database, range: DocEffectRange): Map<string, number> {
  const project = canonicalProjectNameExpr(db, 's.project_name');
  const rows = db.query(
    `SELECT ${project} AS project, COUNT(DISTINCT r.session_id || char(0) || COALESCE(r.turn_id, r.id)) AS n
       FROM requests r JOIN sessions s ON s.id = r.session_id
      WHERE r.type = 'prompt' AND r.prompt_origin = 'human'
        AND r.timestamp >= ? AND r.timestamp < ?
        AND s.project_name IS NOT NULL
      GROUP BY 1`,
  ).all(range.fromTs, range.toTs) as Array<{ project: string; n: number }>;
  return new Map(rows.map((r) => [r.project, r.n]));
}

/** 15분 칸. 어느 시간대의 자정도 칸의 경계다. */
const QUARTER_MS = 15 * 60_000;

/** 프로젝트(대표 이름)마다 사람이 요청을 보낸 날(이 Mac 의 날짜). 프로젝트를 모르는 대화는 '' 에 든다. */
export function humanDaysByProject(db: Database, range: DocEffectRange): Map<string, Set<string>> {
  const rows = db.query(
    `SELECT DISTINCT COALESCE(${canonicalProjectNameExpr(db, 's.project_name')}, '') AS project, r.timestamp / ${QUARTER_MS} AS quarter
       FROM requests r JOIN sessions s ON s.id = r.session_id
      WHERE r.type = 'prompt' AND r.prompt_origin = 'human' AND r.timestamp >= ? AND r.timestamp < ?`,
  ).all(range.fromTs, range.toTs) as Array<{ project: string; quarter: number }>;
  const days = new Map<string, Set<string>>();
  for (const { project, quarter } of rows) {
    const date = new Date(quarter * QUARTER_MS).toLocaleDateString('en-CA');
    days.set(project, (days.get(project) ?? new Set()).add(date));
  }
  return days;
}

export interface DocVerdictCount {
  project: string;
  verdict: TurnHitSummaryRow['verdict'];
  n: number;
}

/** 기간 안 문서 하나(종류·이름)의 판정 수 — 프로젝트(대표 이름)·판정별. 명령 이름 하나뿐인 규칙이라 세지 않는 줄은 뺀다. */
export function countDocTurnVerdicts(
  db: Database,
  args: DocEffectRange & { kind: string; name: string },
): DocVerdictCount[] {
  const project = canonicalProjectNameExpr(db, 's.project_name');
  return db.query(
    `SELECT ${project} AS project, t.verdict AS verdict, COUNT(*) AS n
       FROM turn_hit_summary t JOIN sessions s ON s.id = t.session_id
      WHERE t.kind = ? AND t.doc = ? AND t.turn_at >= ? AND t.turn_at < ?
        AND s.project_name IS NOT NULL AND NOT (t.verdict = 'held' AND t.held_why IS 'broad')
      GROUP BY 1, 2`,
  ).all(args.kind, args.name, args.fromTs, args.toTs) as DocVerdictCount[];
}

export interface DocVersionChange {
  meta_document_id: number;
  kind: string;
  name: string;
  source: string;
  source_root: string | null;
  /** 이 내용을 처음 본 시각 = 고친 시각(동기화 시점이라 실제 저장보다 늦을 수 있다). */
  changed_at: number;
}

/** 기간 안 고친 기록(삭제된 문서 제외). 문서마다 첫 버전은 고친 것이 아니라 뺀다. 오래된 것부터. */
export function listDocVersionChanges(db: Database, range: DocEffectRange): DocVersionChange[] {
  return db.query(
    `SELECT v.meta_document_id, d.type AS kind, d.name, d.source, d.source_root, v.first_seen_at AS changed_at
       FROM meta_document_versions v JOIN meta_documents d ON d.id = v.meta_document_id
      WHERE v.first_seen_at >= ? AND v.first_seen_at < ? AND d.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM meta_document_versions p
           WHERE p.meta_document_id = v.meta_document_id
             AND (p.first_seen_at < v.first_seen_at OR (p.first_seen_at = v.first_seen_at AND p.id < v.id))
        )
      ORDER BY v.first_seen_at, v.id`,
  ).all(range.fromTs, range.toTs) as DocVersionChange[];
}

export interface DocCopyRow {
  id: number;
  source: string;
  source_root: string | null;
  file_path: string | null;
}

/** 같은 종류·이름의 카탈로그 행(삭제된 것 제외) — 링크로 같은 파일을 쓰는 사본을 가려내는 데 쓴다. */
export function listDocCopies(db: Database, kind: string, name: string): DocCopyRow[] {
  return db.query(
    `SELECT id, source, source_root, file_path FROM meta_documents
      WHERE type = ? AND name = ? AND deleted_at IS NULL
      ORDER BY id`,
  ).all(kind, name) as DocCopyRow[];
}
