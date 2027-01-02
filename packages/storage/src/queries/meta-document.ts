/**
 * Meta Document CRUD — Claude Code Behavior Definitions 카탈로그 (v24, Migration 024)
 *
 * 책임:
 *  - .claude/{agents,skills,commands} 디렉토리에서 발견된 Behavior Definitions 정의를
 *    DB에 보존 (multi-source row 모델 — 동일 이름이 여러 source에 있을 수 있음).
 *  - cwd → 호출 매핑(meta_doc_resolutions)을 함께 관리.
 *  - requests 사용 집계(완료된 호출만)와 카탈로그를 LEFT JOIN한 결과 조회 함수 제공.
 *    실패 수는 stats_meta_usage_hourly, 폴더 이름(별칭)으로 부른 호출은 정의 행으로 합친다.
 *
 * 데이터 모델 (meta_documents 테이블):
 *  - type        : 'agent' | 'skill' | 'command'
 *  - name        : agentType / skill name / 슬래시 커맨드 이름
 *  - source      : 'built-in' | 'plugin' | 'userSettings' | 'projectSettings'
 *                  | 'policySettings' | 'bundled' | 'unknown'
 *  - source_root : project면 git root realpath, user면 ~/.claude 절대경로, 그 외 NULL
 *  - file_path   : .md 절대경로 (null = built-in/bundled)
 *  - description : frontmatter description 또는 첫 줄
 *  - user_invocable : skill의 user-invocable 플래그 (1/0)
 *  - frontmatter_json : 원본 frontmatter (JSON 직렬화)
 *  - first_seen_at / last_seen_at / deleted_at (ms)
 *
 *  - 내용 이력(meta_document_versions, Migration 079): 문서별 내용 해시 구간 — recordMetaDocumentVersion
 *
 * 호출자:
 *  - server/meta-docs/synchronizer.ts: upsert + soft delete + 내용 이력
 *  - server/meta-docs/aggregator.ts:   listWithUsage 등 조회
 *  - server/routes/meta-docs.ts:       API 응답
 *
 * 의존성: bun:sqlite Database
 */

import type { Database } from 'bun:sqlite';
import { basename } from 'node:path';
import { assignProjectAliasNumber } from './alias-numbers';
import { forkedCallsSql } from './forked-skills';
import { projectNameIn } from './project-alias';
import { CALL_TOKENS_COLUMN, DEDUP_TOKEN_SUM, responseRank } from './request/response-key';
import { rowTokensSql } from '../domain/token-math';
import { rawKeptFrom } from './usage/usage-rows';

// =============================================================================
// 타입 정의
// =============================================================================

export type MetaDocType = 'agent' | 'skill' | 'command';

export type MetaDocSource =
  | 'built-in'
  | 'plugin'
  | 'userSettings'
  | 'projectSettings'
  | 'policySettings'
  | 'bundled'
  | 'unknown';

/** meta_documents 행 (스캔/upsert 단위). */
export interface MetaDocumentRow {
  id: number;
  type: MetaDocType;
  name: string;
  source: MetaDocSource;
  source_root: string | null;
  file_path: string | null;
  description: string | null;
  user_invocable: number;
  frontmatter_json: string | null;
  first_seen_at: number;
  last_seen_at: number;
  deleted_at: number | null;
}

/** 카탈로그 upsert 입력 — 스캐너가 만들어 주는 형태. */
export interface UpsertMetaDocParams {
  type: MetaDocType;
  name: string;
  source: MetaDocSource;
  source_root: string | null;
  file_path: string | null;
  description: string | null;
  user_invocable: boolean;
  frontmatter_json: string | null;
  /** 동기화 시각 (ms). last_seen_at 갱신 + deleted_at 클리어 키. */
  seen_at: number;
}

/** 카탈로그+집계 LEFT JOIN 결과 (UI 표 한 행). */
export interface MetaDocUsageRow {
  id: number | null;            // 카탈로그 미존재(=호출만 있고 카탈로그에 없음) 시 null
  type: MetaDocType;
  name: string;
  source: MetaDocSource | null;
  source_root: string | null;
  description: string | null;
  user_invocable: number | null;
  /**
   * 모델이 스스로 부를 수 있는 문서인가 — frontmatter `disable-model-invocation: true` 면 false(사용자가 `/이름` 으로만 부름).
   * 카탈로그에 없는 호출(orphan)은 null. 문서 건강은 false 문서의 놓침을 세지 않는다(5.1 기획 K2).
   */
  auto_invocable: boolean | null;
  file_path: string | null;
  /** 완료된 호출 수(PostToolUse 로 확정된 행). 실패한 시도는 failures 로 따로 센다 — 도구 탭·일별 요약과 같은 정의. */
  invocations: number;
  /** 실패한 호출 수(PostToolUseFailure, 사용자 중단 제외 — stats_meta_usage_hourly). 시도 수 = invocations + failures. */
  failures: number;
  total_tokens: number;
  total_duration_ms: number;
  last_used_at: number | null;
  first_used_at: number | null;
  first_seen_at: number | null;  // 카탈로그 등록 시각 (호출 0회여도 non-null) — STALE 판정용
  deleted_at: number | null;
}

// =============================================================================
// CRUD — 카탈로그
// =============================================================================

const SQL_UPSERT_META_DOC = `
  INSERT INTO meta_documents (
    type, name, source, source_root, file_path, description,
    user_invocable, frontmatter_json, first_seen_at, last_seen_at, deleted_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
  ON CONFLICT(type, name, source, source_root) DO UPDATE SET
    file_path        = excluded.file_path,
    description      = excluded.description,
    user_invocable   = excluded.user_invocable,
    frontmatter_json = excluded.frontmatter_json,
    last_seen_at     = excluded.last_seen_at,
    deleted_at       = NULL
  RETURNING id
`;

/**
 * Behavior Definitions 1건 upsert. 동일 (type,name,source,source_root)가 있으면
 * 메타 정보를 갱신하고 last_seen_at을 새로 찍으며 deleted_at을 NULL로 복원.
 *
 * @returns 해당 행의 id
 */
export function upsertMetaDocument(db: Database, params: UpsertMetaDocParams): number {
  const row = db.query(SQL_UPSERT_META_DOC).get(
    params.type,
    params.name,
    params.source,
    params.source_root,
    params.file_path,
    params.description,
    params.user_invocable ? 1 : 0,
    params.frontmatter_json,
    params.seen_at,
    params.seen_at,
  ) as { id: number } | null;

  if (!row) throw new Error('upsertMetaDocument: no row returned');
  // 위치 프로젝트(루트 마지막 폴더 이름 — 문서 건강 개요 locations[].project 와 같은 규칙)에도 가리기 번호를 준다.
  // 세션 기록만 번호를 주면 세션이 없는 프로젝트(전역 위치·기간 밖)는 번호가 없어 화면이 '내용 가림' 으로만 보인다.
  if (params.source_root) assignProjectAliasNumber(db, basename(params.source_root), params.seen_at);
  return row.id;
}

/**
 * 특정 source(+선택적 source_root)에서 seen_at 이전에 발견됐던 행 중
 * 이번 스캔에서 갱신되지 않은 것을 soft delete.
 *
 * SessionStart 동기화 끝에 호출 — 카탈로그에서 사라진 파일을 deleted_at으로 마킹.
 */
export function markMissingAsDeleted(
  db: Database,
  filter: { source: MetaDocSource; source_root: string | null; before: number },
): number {
  const useNullRoot = filter.source_root === null;
  const sql = useNullRoot
    ? `UPDATE meta_documents
         SET deleted_at = ?
       WHERE source = ?
         AND source_root IS NULL
         AND deleted_at IS NULL
         AND last_seen_at < ?`
    : `UPDATE meta_documents
         SET deleted_at = ?
       WHERE source = ?
         AND source_root = ?
         AND deleted_at IS NULL
         AND last_seen_at < ?`;

  const now = Date.now();
  const result = useNullRoot
    ? db.query(sql).run(now, filter.source, filter.before)
    : db.query(sql).run(now, filter.source, filter.source_root, filter.before);

  return Number(result.changes ?? 0);
}

/**
 * 특정 source_root 아래 모든 활성 항목을 즉시 soft-delete.
 *
 * markMissingAsDeleted는 last_seen_at < before 조건으로 "이번 스캔에 없는 것만" 지우지만,
 * 이 함수는 source_root 디렉토리 자체가 사라진 경우처럼 "전체를 무조건 삭제"해야 할 때 사용.
 * source 를 지정하지 않으면 해당 source_root를 가진 모든 source의 항목이 삭제된다.
 *
 * @returns 삭제된 행 수
 */
export function softDeleteBySourceRoot(
  db: Database,
  source_root: string,
  source?: MetaDocSource,
): number {
  const now = Date.now();
  if (source) {
    const result = db.query(
      `UPDATE meta_documents
         SET deleted_at = ?
       WHERE source_root = ?
         AND source = ?
         AND deleted_at IS NULL`,
    ).run(now, source_root, source);
    return Number(result.changes ?? 0);
  }
  const result = db.query(
    `UPDATE meta_documents
       SET deleted_at = ?
     WHERE source_root = ?
       AND deleted_at IS NULL`,
  ).run(now, source_root);
  return Number(result.changes ?? 0);
}

// =============================================================================
// 내용 이력 (Migration 079 — DF5, ADR-008 결정 2)
// =============================================================================

/** 문서 내용 이력 1행 — 같은 내용(해시)이 이어진 구간. */
export interface MetaDocumentVersionRow {
  id: number;
  meta_document_id: number;
  /** 파일 전체 sha256 hex (meta-docs synchronizer 가 계산) */
  content_hash: string;
  first_seen_at: number;
  last_seen_at: number;
}

/**
 * 동기화에서 본 내용 해시를 이력에 남긴다.
 * 직전 행과 해시가 같으면 그 행의 last_seen_at 만 늘리고, 다르면(처음 포함) 새 행을 넣는다.
 * 예전 내용으로 되돌려도 새 행이라 "바뀐 날" 이 남는다(079 머리 주석).
 *
 * @returns 'inserted' | 'touched'
 */
export function recordMetaDocumentVersion(
  db: Database,
  params: { meta_document_id: number; content_hash: string; seen_at: number },
): 'inserted' | 'touched' {
  const latest = db.query(
    `SELECT id, content_hash FROM meta_document_versions
      WHERE meta_document_id = ?
      ORDER BY first_seen_at DESC, id DESC
      LIMIT 1`,
  ).get(params.meta_document_id) as { id: number; content_hash: string } | null;

  if (latest && latest.content_hash === params.content_hash) {
    db.query(`UPDATE meta_document_versions SET last_seen_at = MAX(last_seen_at, ?) WHERE id = ?`)
      .run(params.seen_at, latest.id);
    return 'touched';
  }
  db.query(
    `INSERT INTO meta_document_versions (meta_document_id, content_hash, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?)`,
  ).run(params.meta_document_id, params.content_hash, params.seen_at, params.seen_at);
  return 'inserted';
}

/** 문서 하나의 내용 이력 — 오래된 것부터. */
export function listMetaDocumentVersions(db: Database, metaDocumentId: number): MetaDocumentVersionRow[] {
  return db.query(
    `SELECT id, meta_document_id, content_hash, first_seen_at, last_seen_at
       FROM meta_document_versions
      WHERE meta_document_id = ?
      ORDER BY first_seen_at, id`,
  ).all(metaDocumentId) as MetaDocumentVersionRow[];
}

// =============================================================================
// CRUD — 해소 매핑
// =============================================================================

/**
 * 특정 cwd에 대한 resolution을 한 번에 교체.
 *
 * 기존 cwd의 (type, name) 매핑을 모두 삭제 → 새 매핑 일괄 INSERT.
 * SessionStart 동기화 끝에 호출.
 */
export function replaceResolutionsForCwd(
  db: Database,
  cwd: string,
  rows: Array<{ type: MetaDocType; name: string; meta_document_id: number }>,
): void {
  const tx = db.transaction(() => {
    db.query('DELETE FROM meta_doc_resolutions WHERE cwd = ?').run(cwd);
    if (rows.length === 0) return;
    const stmt = db.prepare(
      'INSERT INTO meta_doc_resolutions (cwd, type, name, meta_document_id) VALUES (?, ?, ?, ?)',
    );
    for (const r of rows) {
      stmt.run(cwd, r.type, r.name, r.meta_document_id);
    }
  });
  tx();
}

// =============================================================================
// 조회 — 카탈로그 + 사용 집계
// =============================================================================

export interface ListMetaDocsFilter {
  /** 카탈로그 source_root 매칭 (project 스코프 한정). 미지정 시 전체. */
  source_root?: string | null;
  /** 'agent' | 'skill' | 'command' 필터. */
  type?: MetaDocType;
  /** soft-deleted 포함 여부 (기본 false). */
  includeDeleted?: boolean;
  /**
   * 사용 집계 시간 윈도우(Unix ms). 미지정 시 전체 기간(원본 보존 기간 안).
   *
   * meta-docs-date-range-filter (2026-05-21): 카탈로그 영역이 글로벌 date-range 필터에
   * 무관하게 노출되던 회귀를 수정. 화면 상단 #dateFilter가 발행하는 active-range를
   * 라우트 → 본 함수까지 전파한다.
   */
  fromTs?: number;
  toTs?: number;
  /**
   * 사용 집계 project_name 필터. 주어지면 sessions JOIN으로 좁혀
   * 해당 project_name 세션의 호출만 invocations/last_used_at 집계에 합산한다.
   *
   * meta-docs-project-filter-parity (2026-05-21):
   *   기존에는 ego-graph(getMetaFlowEgo)만 project 필터를 적용하고 카탈로그는
   *   sessions JOIN 없이 전체 집계를 노출해, 사이드바 project 필터가 켜진 상태에서
   *   카탈로그 invocations와 ego-graph centerTurns가 어긋나는 모순이 있었다.
   *   (대표 케이스: orphan session 호출이 카탈로그에는 2회로 잡히지만 ego-graph는
   *    0턴 안내로 빠지는 현상.)
   *   project가 지정되면 sessions에 매칭되지 않는 orphan session 호출은 카탈로그에서도
   *   제외되어 두 화면이 동일 집계를 보인다.
   *   미지정 시 sessions JOIN 없이 전체 호출을 그대로 집계(=기존 동작).
   */
  project?: string;
}

/**
 * 카탈로그를 사용 집계와 LEFT JOIN하여 한 표로 반환.
 *
 * - 카탈로그에만 있고 호출 0건 → invocations=0, last_used_at=null (정리 후보)
 * - 호출만 있고 카탈로그 미존재 → 카탈로그 컬럼이 null인 행 (id=null로 식별)
 * - source_root 필터: 'NULL' 의미가 글로벌이므로 함수 인자에서 'globalOnly' 키 따로 처리하지 않고
 *   호출자가 source_root='~/.claude' 같은 절대 경로를 넘기면 글로벌만 보임.
 */
export function listMetaDocsWithUsage(
  db: Database,
  filter: ListMetaDocsFilter = {},
): MetaDocUsageRow[] {
  // SQLite는 FULL OUTER JOIN을 지원 안 함 → LEFT JOIN + UNION ALL로 시뮬레이션.
  // 두 SELECT가 각자 자체 WHERE를 쓰기 때문에 파라미터를 두 번 바인딩해야 한다.
  const leftConds: string[] = [];
  const leftParams: (string | number)[] = [];

  if (!filter.includeDeleted) {
    leftConds.push('d.deleted_at IS NULL');
  }
  if (filter.type) {
    leftConds.push('d.type = ?');
    leftParams.push(filter.type);
  }
  if (filter.source_root !== undefined) {
    if (filter.source_root === null) {
      leftConds.push('d.source_root IS NULL');
    } else {
      leftConds.push('d.source_root = ?');
      leftParams.push(filter.source_root);
    }
  }
  const leftWhere = leftConds.length ? `WHERE ${leftConds.join(' AND ')}` : '';

  // UNION 뒤쪽(orphan 호출 — 카탈로그에 없음)은 type만 추가 필터로 적용.
  const orphanFilter = filter.type ? 'AND u.type = ?' : '';
  const orphanParams: (string | number)[] = filter.type ? [filter.type] : [];

  // source_root 필터가 있으면 orphan은 source 정보가 없으므로 매칭 불가 → 비활성.
  // (카탈로그에 없는 호출은 어디 source인지 모르므로 source_root 필터 시 자동 제외)
  const includeOrphans = filter.source_root === undefined;

  // 사용 집계 — 단일 `WITH usage` CTE 로 묶어 LEFT JOIN + orphan UNION 양쪽에서 재사용(SQLite 가 1회 materialize).
  //   - Skill/Agent 는 `tool_name IN ('Agent','Skill')` + `GROUP BY tool_name, tool_detail` 로 써야
  //     부분 인덱스(idx_requests_meta_doc*)가 채택된다(meta-docs-query-cte 2026-06-07).
  //   - 호출 수는 **완료된 호출만** 센다(ux-clarity 점검 M-5). 실패한 호출은 PostToolUse 가 오지 않아
  //     pre_tool 행으로 남는데, 예전엔 이 행까지 세어 도구 탭(완료만)·일별 요약(calls)과 숫자가 달랐다.
  //     규칙은 stats_meta_usage_hourly 트리거(073)와 같다 — 실패 수는 아래 failures 로 따로 붙인다.
  //   - 예전의 전체 기간 경로(v_meta_doc_usage VIEW)는 pre_tool 을 거르지 못해 쓰지 않는다. 기간이 없으면
  //     timestamp 절을 [0, MAX_SAFE_INTEGER] 로 무효화한다.
  //   - project 가 주어지면 sessions(project_name, 별칭 포함) 세션의 호출만 합산한다
  //     (meta-docs-project-filter-parity — 흐름 그래프와 같은 집계).
  const hasProject = filter.project !== undefined && filter.project !== '';
  const rangeFrom = filter.fromTs !== undefined ? filter.fromTs : 0;
  const rangeTo   = filter.toTs   !== undefined ? filter.toTs   : Number.MAX_SAFE_INTEGER;
  // 프로젝트 별칭(Migration 070): 개명 전 이름의 세션도 같은 프로젝트로 묶어 IN 목록으로 푼다.
  const projectMatch = hasProject ? projectNameIn(db, 'project_name', filter.project!) : null;
  const projectClause = projectMatch
    ? `AND session_id IN (SELECT id FROM sessions WHERE ${projectMatch.sql})`
    : '';

  // 갈라 실행된(forked) 스킬은 requests 에 없다. 원본보다 오래 남으므로 원본이 지워진 기간의 것은 빼야 나머지와 같은 기간이 된다.
  const forked = forkedCallsSql(db, { fromTs: Math.max(rangeFrom, rawKeptFrom(db)), toTs: rangeTo, project: hasProject ? filter.project : undefined });

  const usageCte = `
    SELECT
      CASE tool_name WHEN 'Agent' THEN 'agent' ELSE 'skill' END AS type,
      tool_detail AS name,
      COUNT(*) AS invocations,
      -- 응답 토큰은 도구 탭과 같은 규칙(response-key.ts): (문서, 응답)마다 한 번, 토큰을 정확히 읽은 행만.
      --   한 응답에서 병렬로 3번 부르면 행 3개가 같은 응답 토큰을 가진다.
      COALESCE(${DEDUP_TOKEN_SUM}, 0) AS total_tokens,
      COALESCE(SUM(duration_ms),  0)  AS total_duration_ms,
      MAX(timestamp) AS last_used_at,
      MIN(timestamp) AS first_used_at
    FROM (
      SELECT tool_name, tool_detail, ${CALL_TOKENS_COLUMN}, tokens_confidence, duration_ms, timestamp,
             ${responseRank('tool_name, tool_detail')} AS resp_rn
      FROM requests
      WHERE tool_name IN ('Agent', 'Skill') AND tool_detail IS NOT NULL
        AND (event_type IS NULL OR event_type != 'pre_tool')
        AND timestamp >= ? AND timestamp <= ?
        ${projectClause}
    )
    GROUP BY tool_name, tool_detail
    UNION ALL
    -- 직접 호출(\`/이름\`, DF4): 같은 이름의 command 문서가 있으면 command, 없고 skill 문서가 있으면 skill 로 센다
    --   (스킬도 \`/commit\` 처럼 직접 부른다 — type 이 아니라 이름으로 맞춘다, ADR-008 결정 4·M1). 한 곳에만 센다.
    SELECT CASE
        WHEN EXISTS (SELECT 1 FROM meta_documents m WHERE m.type = 'command' AND m.name = slash_command AND m.deleted_at IS NULL) THEN 'command'
        WHEN EXISTS (SELECT 1 FROM meta_documents m WHERE m.type = 'skill' AND m.name = slash_command AND m.deleted_at IS NULL) THEN 'skill'
        ELSE 'command'
      END, slash_command, COUNT(*),
      COALESCE(SUM(${rowTokensSql()}), 0),
      COALESCE(SUM(duration_ms),  0),
      MAX(timestamp), MIN(timestamp)
    -- 색인을 지정하지 않으면 플래너가 시각 색인으로 기간 안 요청을 모두 읽는다(직접 호출은 그중 극히 일부).
    FROM requests INDEXED BY idx_requests_slash
    WHERE slash_command IS NOT NULL AND slash_command != ''
      AND timestamp >= ? AND timestamp <= ?
      ${projectClause}
    GROUP BY slash_command
    UNION ALL
    SELECT 'skill', f.name, COUNT(*), 0, 0, MAX(f.called_at), MIN(f.called_at) ${forked.sql} GROUP BY f.name
  `;

  // CTE 는 1회만 바인딩(materialize). requests 2 분기 × (from, to, project?) 와 갈라 실행된 것의 파라미터.
  const ofRequests = [rangeFrom, rangeTo, ...(projectMatch?.params ?? [])];
  const usageCteParams: (string | number)[] = [...ofRequests, ...ofRequests, ...forked.params];

  const sql = `
    WITH usage_raw AS (${usageCte}),
    -- 스킬 문서는 Skill 도구 호출 행과 직접 호출 행 둘이 올 수 있어 (type, name) 으로 한 번 더 합친다.
    usage AS (
      SELECT type, name,
        SUM(invocations) AS invocations, SUM(total_tokens) AS total_tokens, SUM(total_duration_ms) AS total_duration_ms,
        MAX(last_used_at) AS last_used_at, MIN(first_used_at) AS first_used_at
      FROM usage_raw
      GROUP BY type, name
    )
    SELECT
      d.id              AS id,
      d.type            AS type,
      d.name            AS name,
      d.source          AS source,
      d.source_root     AS source_root,
      d.description     AS description,
      d.user_invocable  AS user_invocable,
      CASE WHEN ${modelInvocationDisabledSql('d')} THEN 0 ELSE 1 END AS auto_invocable,
      d.file_path       AS file_path,
      COALESCE(u.invocations, 0)        AS invocations,
      COALESCE(u.total_tokens, 0)       AS total_tokens,
      COALESCE(u.total_duration_ms, 0)  AS total_duration_ms,
      u.last_used_at    AS last_used_at,
      u.first_used_at   AS first_used_at,
      d.first_seen_at   AS first_seen_at,
      d.deleted_at      AS deleted_at
    FROM meta_documents d
    LEFT JOIN usage u
      ON u.type = d.type AND u.name = d.name
    ${leftWhere}
    ${includeOrphans ? `
    UNION ALL
    SELECT
      NULL, u.type, u.name, NULL, NULL, NULL, NULL, NULL, NULL,
      u.invocations, u.total_tokens, u.total_duration_ms,
      u.last_used_at, u.first_used_at, NULL, NULL
    FROM usage u
    WHERE NOT EXISTS (
      SELECT 1 FROM meta_documents d2
       WHERE d2.type = u.type
         AND d2.name = u.name
         AND d2.deleted_at IS NULL
    )
    ${orphanFilter}
    ` : ''}
  `;

  // 바인딩 순서 (CTE materialize 로 usage 파라미터는 1회만):
  //   1) WITH usage 의 CTE 파라미터 (usageCteParams)
  //   2) 카탈로그 LEFT 조건 (type/source_root)
  //   3) (orphan) type 필터 파라미터 — usage 는 CTE 재참조라 추가 바인딩 없음
  const allParams: (string | number)[] = [
    ...usageCteParams,
    ...leftParams,
    ...(includeOrphans ? orphanParams : []),
  ];
  const rows = (db.query(sql).all(...allParams) as Array<Omit<MetaDocUsageRow, 'failures' | 'auto_invocable'> & { auto_invocable: number | null }>)
    .map((r) => ({ ...r, auto_invocable: r.auto_invocable == null ? null : r.auto_invocable === 1, failures: 0 }));

  const aliases = buildAliasMap(rows);
  const merged = includeOrphans ? mergeAliasOrphans(rows, aliases) : rows;
  addFailures(db, merged, aliases, {
    fromTs: filter.fromTs, toTs: filter.toTs, project: hasProject ? filter.project! : undefined,
    type: filter.type, includeOrphans,
  });
  return merged.sort(compareUsage);
}

/**
 * frontmatter 에 `disable-model-invocation: true`(YAML 불린 또는 따옴표 문자열)가 있는가 — SQL 조건식.
 * 스캐너가 frontmatter 전체를 frontmatter_json 에 저장하므로 마이그레이션 없이 읽는다.
 */
export function modelInvocationDisabledSql(alias: string): string {
  return `json_extract(${alias}.frontmatter_json, '$."disable-model-invocation"') IN (1, 'true')`;
}

/** 기본 순서 — invocations desc, 동률이면 last_used_at desc(없는 행 뒤로). 예전 SQL ORDER BY 와 같다. */
function compareUsage(a: MetaDocUsageRow, b: MetaDocUsageRow): number {
  if (b.invocations !== a.invocations) return b.invocations - a.invocations;
  return (b.last_used_at ?? -Infinity) - (a.last_used_at ?? -Infinity);
}

export const aliasKey = (type: string, name: string): string => `${type}\u0000${name}`;

/**
 * 정의 파일 위치에서 나오는 호출 이름 — 스킬은 폴더 이름(`skills/<dir>/SKILL.md`), 에이전트·명령은 파일 이름.
 * Claude Code 는 frontmatter name 과 폴더 이름 어느 쪽으로도 부를 수 있어(예: `cc:fetch` ↔ `claudecode-fetch`)
 * 두 이름의 호출이 모두 requests 에 남는다(ux-clarity 점검 M-12).
 */
export function metaDocCallAlias(type: MetaDocType, filePath: string | null): string | null {
  if (!filePath) return null;
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  const base = parts[parts.length - 1];
  if (!base) return null;
  if (type === 'skill') return base === 'SKILL.md' && parts.length >= 2 ? parts[parts.length - 2] : null;
  return base.endsWith('.md') ? base.slice(0, -3) : null;
}

/**
 * (type, 별칭) → 정의 이름. 지금 있는 정의(삭제 안 됨)만 보고, 별칭이 다른 정의의 이름과 같으면
 * 그 정의가 이긴다(별칭으로 가로채지 않는다).
 */
export function buildAliasMap(rows: ReadonlyArray<Pick<MetaDocUsageRow, 'id' | 'type' | 'name' | 'file_path' | 'deleted_at'>>): Map<string, string> {
  const names = new Set<string>();
  for (const r of rows) if (r.id != null && r.deleted_at == null) names.add(aliasKey(r.type, r.name));
  const map = new Map<string, string>();
  for (const r of rows) {
    if (r.id == null || r.deleted_at != null) continue;
    const alias = metaDocCallAlias(r.type, r.file_path);
    if (!alias || alias === r.name || names.has(aliasKey(r.type, alias))) continue;
    map.set(aliasKey(r.type, alias), r.name);
  }
  return map;
}

/**
 * 부른 이름 → 문서. 「/이름」으로 부른 것은 그 이름의 명령이 없고 스킬이 있으면 스킬이고, 폴더 이름으로 부른 것은 그 문서의 것이다.
 * listMetaDocsWithUsage 와 같은 규칙이다.
 */
export function docNamer(docs: Parameters<typeof buildAliasMap>[0]): (kind: MetaDocType, called: string) => { kind: MetaDocType; name: string } {
  const aliases = buildAliasMap(docs);
  const live = new Set(docs.filter((d) => d.deleted_at == null).map((d) => aliasKey(d.type, d.name)));
  return (as, called) => {
    const kind = as === 'command' && !live.has(aliasKey(as, called)) && live.has(aliasKey('skill', called)) ? 'skill' : as;
    return { kind, name: aliases.get(aliasKey(kind, called)) ?? called };
  };
}

const namedRows = (db: Database): MetaDocUsageRow[] =>
  db.query('SELECT id, type, name, file_path, deleted_at FROM meta_documents').all() as MetaDocUsageRow[];

/** 지운 것까지 모든 등록 행으로 만든 docNamer. */
export const namerOf = (db: Database): ReturnType<typeof docNamer> => docNamer(namedRows(db));

/**
 * 폴더(파일) 이름이 문서 이름과 다른 스킬과 명령: 폴더 이름 → 그 이름의 문서들.
 * sure 는 「/폴더이름」이 어느 문서인지 아나. 문서가 둘이거나, 바로 그 이름인 문서가 따로 있으면 모른다.
 */
export function slashAliases(db: Database): Map<string, { docs: Array<{ kind: MetaDocType; name: string }>; sure: boolean }> {
  const live = namedRows(db).filter((r) => r.deleted_at == null && r.type !== 'agent');
  const names = new Set(live.map((r) => r.name));
  const byFolder = new Map<string, Map<string, { kind: MetaDocType; name: string }>>();
  for (const { type: kind, name, file_path } of live) {
    const folder = metaDocCallAlias(kind, file_path);
    if (folder && folder !== name) byFolder.set(folder, (byFolder.get(folder) ?? new Map()).set(aliasKey(kind, name), { kind, name }));
  }
  return new Map([...byFolder].map(([folder, docs]) => [folder, { docs: [...docs.values()], sure: docs.size === 1 && !names.has(folder) }]));
}

/** 별칭 이름으로 잡힌 미등록 행을 정의 행(같은 이름의 모든 경로 행)에 더하고 미등록 행은 지운다. */
function mergeAliasOrphans(rows: MetaDocUsageRow[], aliases: Map<string, string>): MetaDocUsageRow[] {
  if (aliases.size === 0) return rows;
  const out: MetaDocUsageRow[] = [];
  const pending: MetaDocUsageRow[] = [];
  for (const r of rows) {
    if (r.id == null && aliases.has(aliasKey(r.type, r.name))) pending.push(r);
    else out.push(r);
  }
  for (const o of pending) {
    const target = aliases.get(aliasKey(o.type, o.name))!;
    for (const r of out) {
      if (r.id == null || r.type !== o.type || r.name !== target) continue;
      r.invocations += o.invocations;
      r.total_tokens += o.total_tokens;
      r.total_duration_ms += o.total_duration_ms;
      r.last_used_at = maxNullable(r.last_used_at, o.last_used_at);
      r.first_used_at = minNullable(r.first_used_at, o.first_used_at);
    }
  }
  return out;
}

function maxNullable(a: number | null, b: number | null): number | null {
  return a == null ? b : b == null ? a : Math.max(a, b);
}
function minNullable(a: number | null, b: number | null): number | null {
  return a == null ? b : b == null ? a : Math.min(a, b);
}

/**
 * 실패 수를 붙인다 — stats_meta_usage_hourly.failures(PostToolUseFailure, 사용자 중단 제외)가 단일 출처.
 * 시간 버킷이라 기간 경계는 시 단위로 넓게 잡힌다(일별 요약 getMetaUsageDaily 와 같은 규칙).
 * 정의 행이 없는 이름의 실패는 미등록 행으로 더한다(완료 호출 0 이어도 사용 흔적이다).
 */
function addFailures(
  db: Database,
  rows: MetaDocUsageRow[],
  aliases: Map<string, string>,
  f: { fromTs?: number; toTs?: number; project?: string; type?: MetaDocType; includeOrphans: boolean },
): void {
  const where: string[] = ['h.failures > 0'];
  const params: Array<string | number> = [];
  if (f.fromTs !== undefined) { where.push('h.hour_ts >= ?'); params.push(Math.floor(f.fromTs / 1000 / 3600) * 3600); }
  if (f.toTs !== undefined) { where.push('h.hour_ts <= ?'); params.push(Math.floor(f.toTs / 1000)); }
  if (f.type) { where.push('h.kind = ?'); params.push(f.type); }
  if (f.project) {
    const m = projectNameIn(db, 'COALESCE(s.project_name, h.project_name)', f.project);
    where.push(m.sql);
    params.push(...m.params);
  }
  const failures = db.query(`
    SELECT h.kind AS type, h.name AS name, SUM(h.failures) AS failures
      FROM stats_meta_usage_hourly h
      LEFT JOIN sessions s ON s.id = h.session_id
     WHERE ${where.join(' AND ')}
     GROUP BY h.kind, h.name
  `).all(...params) as Array<{ type: MetaDocType; name: string; failures: number }>;
  if (failures.length === 0) return;

  const byKey = new Map<string, MetaDocUsageRow[]>();
  for (const r of rows) {
    const k = aliasKey(r.type, r.name);
    const list = byKey.get(k);
    if (list) list.push(r); else byKey.set(k, [r]);
  }
  for (const fl of failures) {
    const name = aliases.get(aliasKey(fl.type, fl.name)) ?? fl.name;
    const targets = byKey.get(aliasKey(fl.type, name));
    if (targets) {
      for (const r of targets) r.failures += fl.failures;
      continue;
    }
    if (!f.includeOrphans) continue;
    const orphan: MetaDocUsageRow = {
      id: null, type: fl.type, name, source: null, source_root: null, description: null,
      user_invocable: null, auto_invocable: null, file_path: null, invocations: 0, failures: fl.failures,
      total_tokens: 0, total_duration_ms: 0, last_used_at: null, first_used_at: null,
      first_seen_at: null, deleted_at: null,
    };
    rows.push(orphan);
    byKey.set(aliasKey(fl.type, name), [orphan]);
  }
}

/**
 * 카탈로그 단일 항목 조회 (file_path로 식별).
 * synchronizer가 mtime 비교 등에 쓸 수도 있어 노출.
 */
export function getMetaDocByFilePath(db: Database, filePath: string): MetaDocumentRow | null {
  const row = db.query('SELECT * FROM meta_documents WHERE file_path = ? LIMIT 1').get(filePath);
  return (row as MetaDocumentRow | null) ?? null;
}

/** 카탈로그 전체 카운트 (디버깅/헬스체크용). */
export function countMetaDocs(db: Database): { total: number; active: number; deleted: number } {
  const row = db.query(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS deleted
    FROM meta_documents
  `).get() as { total: number; active: number; deleted: number };
  return row;
}

// =============================================================================
// 호출 흐름 (Call Flow) — Behavior Definitions 메타 모드의 [Flow] 탭 (ADR meta-docs-flow 2026-05-21)
// =============================================================================
//
// 책임:
//  - 특정 project_name 범위의 requests를 시간 윈도우로 잘라
//    노드(트리거/커맨드/스킬/서브에이전트/도구) + 에지 카운트를 산출.
//  - 라우트 핸들러(routes/meta-docs.ts)가 받아 노드 좌표·시각 변형을 입혀
//    프론트(meta-docs-flow-view.js) 스키마로 매핑한다.
//
// 의존성:
//  - sessions(project_name) ← idx_sessions_project로 효율적 매칭.
//  - requests(turn_id, slash_command, tool_name, tool_detail, timestamp).
//
// 데이터 정의:
//  - 트리거 = 사용자 prompt 턴 = DISTINCT turn_id (시간 윈도우 내).
//  - 커맨드 = slash_command IS NOT NULL인 첫 행을 turn 시작점으로 간주.
//             동일 turn 내 다중 row가 있어도 DISTINCT(turn_id, slash_command)로 1회 카운트.
//  - 스킬   = tool_name='Skill' AND tool_detail IS NOT NULL.
//  - 서브에이전트 = tool_name='Agent' AND tool_detail IS NOT NULL.
//  - 도구   = type='tool_call' AND tool_name NOT IN ('Skill','Agent')
//             AND tool_name NOT LIKE 'mcp__%' (mcp는 별도 kind).
//  - MCP    = tool_name LIKE 'mcp__%'. 표시는 tool_name 그대로(과도한 가공 지양).
//
// 정렬:
//  - 모든 항목 count DESC. 라우트 핸들러가 topN(기본 5)으로 슬라이스해 카드 폭주를 막는다.

export interface MetaFlowAggregate {
  /** project_name 필터에 매칭된 turn(=DISTINCT turn_id) 수. 백분율 계산의 분모. */
  totalTurns: number;
  /** 슬래시 커맨드 사용 빈도. */
  commands: Array<{ name: string; turns: number }>;
  /** Skill 호출 빈도(invocations 기준). */
  skills:   Array<{ name: string; invocations: number }>;
  /** Agent 호출 빈도(invocations 기준). 메인 에이전트 ≠ 서브 에이전트 — 여기는 서브만 잡힌다. */
  agents:   Array<{ name: string; invocations: number }>;
  /** Read/Bash/Edit 등 내장 도구. */
  tools:    Array<{ name: string; invocations: number }>;
  /** MCP 도구. tool_name='mcp__<server>__<tool>' 그대로 노출. */
  mcps:     Array<{ name: string; invocations: number }>;
}

export interface MetaFlowFilter {
  /** sessions.project_name 매칭. null/undefined면 전체 합산. */
  project?: string | null;
  /** 시간 윈도우(일). 기본 7일. */
  windowDays?: number;
  /** 명시적 from/to 우선. 둘 다 주어지면 windowDays는 무시. */
  fromTs?: number;
  toTs?: number;
}

/**
 * 호출 흐름 집계 — Flow 탭의 노드/에지 위상에 필요한 raw count를 반환.
 *
 *  - 단일 함수에 5개 GROUP BY 쿼리를 묶어 한 번에 호출(라운드트립 최소화).
 *  - 빈 프로젝트/윈도우는 모든 배열이 빈 [] 로 채워져 반환되며 totalTurns=0.
 *  - 라우트 핸들러는 결과를 받아 좌표 산출 + 백분율 + nodes/edges로 변형한다.
 *
 * @returns MetaFlowAggregate — 라우트가 시각 스키마로 매핑하기 전 단계 데이터.
 */
export function getMetaFlowAggregate(db: Database, filter: MetaFlowFilter = {}): MetaFlowAggregate {
  const windowDays = filter.windowDays && filter.windowDays > 0 ? filter.windowDays : 7;
  const nowMs = Date.now();
  const fromTs = filter.fromTs ?? (filter.toTs ?? nowMs) - windowDays * 24 * 60 * 60 * 1000;
  const toTs   = filter.toTs   ?? nowMs;

  // 공통 WHERE 조각 — requests 행이 매칭해야 할 조건.
  //   - project 필터는 session_id IN (SELECT id FROM sessions WHERE project_name=?) 패턴(SSoT: getProjectToolStats).
  //   - 시간 윈도우는 timestamp 양 끝 inclusive.
  // 프로젝트 별칭(Migration 070) 포함 — 이름 하나가 IN 목록으로 풀린다(projectParam 은 그 바인딩 배열).
  const projectMatch = filter.project ? projectNameIn(db, 'project_name', filter.project) : null;
  const projectClause = projectMatch
    ? `AND session_id IN (SELECT id FROM sessions WHERE ${projectMatch.sql})`
    : '';
  const projectParam: string[] = projectMatch ? projectMatch.params : [];

  // turn 분모 — DISTINCT turn_id. tool_call/prompt 무관하게 turn_id가 있는 행을 기준으로 잡는다.
  const totalTurnsRow = db.query(`
    SELECT COUNT(DISTINCT turn_id) AS turns
    FROM requests
    WHERE turn_id IS NOT NULL
      AND timestamp >= ? AND timestamp <= ?
      ${projectClause}
  `).get(fromTs, toTs, ...projectParam) as { turns: number } | null;

  const commands = db.query(`
    SELECT slash_command AS name, COUNT(DISTINCT turn_id) AS turns
    FROM requests
    WHERE slash_command IS NOT NULL AND slash_command != ''
      AND timestamp >= ? AND timestamp <= ?
      ${projectClause}
    GROUP BY slash_command
    ORDER BY turns DESC
  `).all(fromTs, toTs, ...projectParam) as Array<{ name: string; turns: number }>;

  const skills = db.query(`
    SELECT tool_detail AS name, COUNT(*) AS invocations
    FROM requests
    WHERE tool_name = 'Skill' AND tool_detail IS NOT NULL
      AND timestamp >= ? AND timestamp <= ?
      ${projectClause}
    GROUP BY tool_detail
    ORDER BY invocations DESC
  `).all(fromTs, toTs, ...projectParam) as Array<{ name: string; invocations: number }>;

  const agents = db.query(`
    SELECT tool_detail AS name, COUNT(*) AS invocations
    FROM requests
    WHERE tool_name = 'Agent' AND tool_detail IS NOT NULL
      AND timestamp >= ? AND timestamp <= ?
      ${projectClause}
    GROUP BY tool_detail
    ORDER BY invocations DESC
  `).all(fromTs, toTs, ...projectParam) as Array<{ name: string; invocations: number }>;

  // 내장 도구 — Skill/Agent/MCP/내장 도구 denylist 제외한 tool_call.
  // denylist 적용 이유: 위 TOOL_DENYLIST 주석 참고.
  const tools = db.query(`
    SELECT tool_name AS name, COUNT(*) AS invocations
    FROM requests
    WHERE type = 'tool_call'
      AND tool_name IS NOT NULL
      AND tool_name NOT IN ('Skill', 'Agent')
      AND tool_name NOT LIKE 'mcp__%'
      AND tool_name NOT IN (${TOOL_DENYLIST_PLACEHOLDERS})
      AND timestamp >= ? AND timestamp <= ?
      ${projectClause}
    GROUP BY tool_name
    ORDER BY invocations DESC
  `).all(...TOOL_DENYLIST_PARAMS, fromTs, toTs, ...projectParam) as Array<{ name: string; invocations: number }>;

  const mcps = db.query(`
    SELECT tool_name AS name, COUNT(*) AS invocations
    FROM requests
    WHERE tool_name LIKE 'mcp__%'
      AND timestamp >= ? AND timestamp <= ?
      ${projectClause}
    GROUP BY tool_name
    ORDER BY invocations DESC
  `).all(fromTs, toTs, ...projectParam) as Array<{ name: string; invocations: number }>;

  return {
    totalTurns: totalTurnsRow?.turns ?? 0,
    commands,
    skills,
    agents,
    tools,
    mcps,
  };
}

// =============================================================================
// Meta Flow Ego-Graph — 단일 메타 문서 중심 BFS 호출 트리 (depth ≤ 3, meta-docs-flow-tree)
// =============================================================================
//
// 책임:
//  - 특정 메타 문서(슬래시 커맨드 / 스킬 / 서브에이전트) 하나를 "중심"으로 잡고,
//    parent_tool_use_id 체인을 BFS로 따라가며 직접 호출된 자식 트리(최대 3단)를
//    수집한다. "공출현(같은 turn에 등장)"이 아니라 "실제 호출 입증" 만 노출한다.
//  - 라우트 핸들러(routes/meta-docs.ts)가 받아 depth 컬럼 + nodes/edges 시각
//    스키마로 매핑한다.
//
// 데이터 정의:
//  - centerSeed = (centerType, centerName) 매칭 행의 tool_use_id 집합
//      • command : slash_command = centerName  (Migration 037으로 tool_use_id='slash:'||turn_id 부여)
//      • skill   : tool_name='Skill' AND tool_detail = centerName
//      • agent   : tool_name='Agent' AND tool_detail = centerName
//  - frontier(d) = depth d-1에서 새로 추가된 자식들의 tool_use_id 집합
//  - children(d) = parent_tool_use_id IN frontier(d) 인 requests 행 — 이 중 분류된 (kind,name)을
//                  카탈로그 화이트리스트로 통과시켜 노드/엣지에 누적
//  - centerTurns = 중심이 등장한 DISTINCT turn_id 수 (백분율 분모)
//
// 카탈로그 화이트리스트:
//  - kind='skill' / kind='agent' → meta_documents(type, name, deleted_at IS NULL) 매칭만 통과
//  - kind='mcp' → 무조건 통과 (외부 서버 도구는 meta_documents에 등록되지 않음)
//  - kind='tool' → 전체 제외 (내장 도구는 메타 문서가 아니라는 사용자 정책)
//
// 트리 dedup:
//  - 노드 키 = (kind, name) — 동일 자식이 여러 부모로부터 호출되면 가장 얕은 depth에 1개만 보존,
//    count는 distinct turn 수.
//  - 엣지 키 = (fromKind, fromName, toKind, toName) — 같은 부모→자식 호출도 distinct turn count.
//  - self 호출 제외 — center 자신과 동일 (kind, name)은 결과에서 제거.
//  - 사슬 보존(transit): 카탈로그 미등록 skill/agent, 내장 도구(Bash/Read/...)는 노드/엣지에
//    포함되지 않지만 frontier는 통과시켜 그 아래/위 실제 메타 문서까지 추적한다.
//  - 깊이 상한 = BFS_MAX_DEPTH (32) — 사실상 무제한, 무한 루프/사이클 방어용 안전 상한.

const BFS_MAX_DEPTH = 32;

/** SQLite IN(?,?,...) placeholder 폭주 방지용 chunk 크기. */
const BFS_FRONTIER_CHUNK = 800;

//
// Tool 컬럼 denylist:
//   getMetaFlowAggregate의 도구 카테고리는 거의 모든 turn에 등장하는 Claude Code
//   내장 도구(Read/Edit/Bash 등)로 채워져 시각적 노이즈가 심하다. 호출 흐름을 보고
//   싶은 사용자에게는 의미가 없으므로 쿼리 단계에서 제외해 불필요한 행을 가져오지
//   않는다. multi-agent 조정용 도구(TaskUpdate/TaskCreate/TaskGet)와 Skill/Agent/
//   MCP는 별도 컬럼이므로 본 denylist의 영향을 받지 않는다.
const TOOL_DENYLIST = [
  'Bash',
  'Read',
  'Edit',
  'Write',
  'Glob',
  'Grep',
  'MultiEdit',
  'NotebookEdit',
  'TodoWrite',
  'WebFetch',
  'WebSearch',
] as const;

/** SQL IN (...) placeholders + bind values for TOOL_DENYLIST. */
const TOOL_DENYLIST_PLACEHOLDERS = TOOL_DENYLIST.map(() => '?').join(',');
const TOOL_DENYLIST_PARAMS: readonly string[] = TOOL_DENYLIST;

