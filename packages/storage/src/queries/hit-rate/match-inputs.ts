/**
 * queries/hit-rate/match-inputs.ts — 설명 매칭 놓침 후보(HR3a, 5.1)에 쓰는 입력 읽기
 *
 * 책임: 기간·프로젝트 안의 프롬프트(출처·미리보기 원문·프로젝트), 스킬·에이전트 문서(설명·자동 호출 여부·범위),
 *   Skill·Agent 호출, 고른 묶음의 도구 사용을 읽는다. 점수·후보 고르기는 server `hit-rate/match.ts`·`miss-candidates.ts`.
 *   저장하지 않는다 — 결과는 문서 건강 계산 캐시(hit-rate/service)에만 남는다.
 *
 * - 원문은 `requests.preview`(프롬프트 앞 2,000자, server hook/preview.ts PREVIEW_MAX)를 푼다. payload JSON 을 읽지 않는다
 *   (콜드 계산에서 payload 풀기가 가장 비쌌다 — events.ts 머리말). 정리로 미리보기가 지워진 행은 text = null.
 * - 사람 턴만 쓰지만 출처가 미분류(NULL)인 행도 준다 — 서버가 같은 분류기(hook/prompt-origin)로 원문을 본다.
 * - 프로젝트는 별칭을 푼 정식 이름(project-alias canonicalProjectNameExpr) — 문서 뿌리 폴더 이름과 맞춰 본다.
 *
 * 호출자: server `hit-rate/service.ts` computeMissCandidates (문서 건강 Worker 안).
 */

import type { Database } from 'bun:sqlite';
import { decodeText } from '../../payload-codec';
import { getActiveKey } from '../../runtime/encryption';
import { ACTIVE_REQUEST_FILTER_SQL } from '../request/read';
import { canonicalProjectNameExpr, projectNameIn } from '../project-alias';
import { modelInvocationDisabledSql } from '../meta-document';
import type { HitRateRange } from './events';

export interface MatchPromptRow {
  session_id: string;
  turn_id: string;
  timestamp: number;
  /** 별칭을 푼 프로젝트 이름. 세션에 프로젝트가 없으면 null. */
  project: string | null;
  /** DF3 가 저장한 출처(human·auto·unknown). 미분류면 null. */
  stored_origin: string | null;
  /** 사람이 치지 않은 새 지시의 종류(097 peer·scheduled). 아니면 null. */
  stored_instruction: string | null;
  /** 저장된 직접 호출 이름(선행 `/` 없음). */
  slash_command: string | null;
  /** 미리보기 원문(앞 2,000자). 지워졌거나 못 풀면 null. */
  text: string | null;
}

export interface MatchDocRow {
  id: number;
  kind: 'skill' | 'agent' | 'command';
  name: string;
  source: string;
  /** 프로젝트 문서의 뿌리(저장소 루트). 사용자·플러그인 문서는 전역. */
  source_root: string | null;
  /** 문서 파일 경로. 링크 복사본을 원본과 가려 볼 때 쓴다. */
  file_path: string | null;
  description: string | null;
  /** `disable-model-invocation: true` 가 아니면 true(5.1 기획 K2). */
  auto_invocable: boolean;
  first_seen_at: number;
}

export interface MatchCallRow {
  session_id: string;
  turn_id: string;
  kind: 'skill' | 'agent';
  name: string;
  timestamp: number;
}

function safeDecode(value: string | null, algo: string | null, key: Buffer | null): string | null {
  try {
    return decodeText(value, algo, key);
  } catch {
    return null;
  }
}

/** timeIndexed=false 면 시각 조건에 `+` 를 붙여 시각 인덱스를 못 쓰게 한다 — 다른 조건의 부분 인덱스를 타게 할 때. */
function rangeWhere(db: Database, range: HitRateRange, timeIndexed = true): { sql: string; params: (string | number)[] } {
  const ts = timeIndexed ? 'r.timestamp' : '+r.timestamp';
  const conds = ['r.turn_id IS NOT NULL', `${ts} >= ?`, `${ts} <= ?`];
  const params: (string | number)[] = [range.fromTs, range.toTs];
  if (range.project) {
    const m = projectNameIn(db, 's.project_name', range.project);
    conds.push(m.sql);
    params.push(...m.params);
  }
  return { sql: conds.join(' AND '), params };
}

/** 기간 안 프롬프트(사람·미분류·새 지시만 원문을 푼다 — 나머지 자동 턴은 묶음에 합칠 때만 쓴다). 시간 오름차순. */
export function listMatchPrompts(db: Database, range: HitRateRange): MatchPromptRow[] {
  const key = getActiveKey();
  const w = rangeWhere(db, range);
  const rows = db
    .query(
      `SELECT r.session_id, r.turn_id, r.timestamp, r.prompt_origin AS stored_origin, r.prompt_instruction AS stored_instruction, r.slash_command,
              ${canonicalProjectNameExpr(db, 's.project_name')} AS project,
              CASE WHEN r.prompt_origin IS NULL OR r.prompt_origin = 'human' OR r.prompt_instruction IS NOT NULL THEN r.preview END AS preview,
              CASE WHEN r.prompt_origin IS NULL OR r.prompt_origin = 'human' OR r.prompt_instruction IS NOT NULL THEN r.preview_algo END AS preview_algo
       FROM requests r
       LEFT JOIN sessions s ON s.id = r.session_id
       WHERE r.type = 'prompt' AND ${w.sql}
       ORDER BY r.timestamp ASC, r.id ASC`,
    )
    .all(...w.params) as Array<Omit<MatchPromptRow, 'text'> & { preview: string | null; preview_algo: string | null }>;
  return rows.map(({ preview, preview_algo, ...r }) => ({ ...r, text: safeDecode(preview, preview_algo, key) }));
}

/** 활성 스킬·에이전트·명령 문서. 명령은 `/이름` 으로만 부르므로 호출처가 후보에서 뺀다(자동 호출 대상 아님). */
export function listMatchDocs(db: Database): MatchDocRow[] {
  const rows = db
    .query(
      `SELECT id, type AS kind, name, source, source_root, file_path, description, first_seen_at,
              CASE WHEN ${modelInvocationDisabledSql('meta_documents')} THEN 0 ELSE 1 END AS auto_invocable
       FROM meta_documents
       WHERE deleted_at IS NULL
       ORDER BY id ASC`,
    )
    .all() as Array<Omit<MatchDocRow, 'auto_invocable'> & { auto_invocable: number }>;
  return rows.map((r) => ({ ...r, auto_invocable: r.auto_invocable === 1 }));
}

/** 카탈로그 행 하나(삭제된 것은 없음). GET /api/docs-health/docs/:docId/cases 가 주소의 id 를 (종류, 이름) 으로 푼다. */
export function getMatchDoc(db: Database, id: number): MatchDocRow | null {
  const r = db
    .query(
      `SELECT id, type AS kind, name, source, source_root, file_path, description, first_seen_at,
              CASE WHEN ${modelInvocationDisabledSql('meta_documents')} THEN 0 ELSE 1 END AS auto_invocable
       FROM meta_documents WHERE id = ? AND deleted_at IS NULL`,
    )
    .get(id) as (Omit<MatchDocRow, 'auto_invocable'> & { auto_invocable: number }) | null;
  return r ? { ...r, auto_invocable: r.auto_invocable === 1 } : null;
}

/**
 * 기간 안 Skill·Agent 호출(이름 = tool_detail — Skill 은 스킬 이름, Agent 는 subagent_type). 시간 오름차순.
 * 부분 인덱스 idx_requests_meta_doc(tool_name, tool_detail WHERE tool_name IN ('Agent', 'Skill'))를 타게 한다 — 플래너가
 * 시각 인덱스를 고르면 30일 전체 행을 훑어 콜드 0.85초가 걸렸다(운영 사본, 호출 행은 153개). 부분 인덱스 조건과
 * 글자까지 같은 IN 목록이어야 SQLite 가 그 인덱스를 쓸 수 있다고 본다.
 */
export function listMatchCalls(db: Database, range: HitRateRange): MatchCallRow[] {
  const w = rangeWhere(db, range, false);
  const join = range.project ? 'JOIN sessions s ON s.id = r.session_id' : '';
  return db
    .query(
      `SELECT r.session_id, r.turn_id, CASE r.tool_name WHEN 'Skill' THEN 'skill' ELSE 'agent' END AS kind,
              r.tool_detail AS name, r.timestamp
       FROM requests r ${join}
       WHERE r.tool_name IN ('Agent', 'Skill') AND r.tool_detail IS NOT NULL AND ${ACTIVE_REQUEST_FILTER_SQL} AND ${w.sql}
       ORDER BY r.timestamp ASC, r.id ASC`,
    )
    .all(...w.params) as MatchCallRow[];
}

/**
 * 고른 턴들의 도구 사용 수 — 후보 카드의 "그 턴에 대신 한 일". 턴은 (session_id, turn_id) 로 준다.
 * Skill·Agent 는 빼지 않는다(다른 문서를 부른 것도 대신 한 일이다).
 */
export function listTurnToolCounts(
  db: Database,
  turns: ReadonlyArray<{ session_id: string; turn_id: string }>,
): Map<string, Array<{ tool: string; count: number }>> {
  const out = new Map<string, Array<{ tool: string; count: number }>>();
  if (turns.length === 0) return out;
  const rows = db
    .query(
      `SELECT r.session_id, r.turn_id, r.tool_name AS tool, COUNT(*) AS count
       FROM json_each(?) j
       JOIN requests r ON r.session_id = json_extract(j.value, '$[0]') AND r.turn_id = json_extract(j.value, '$[1]')
       WHERE r.tool_name IS NOT NULL AND ${ACTIVE_REQUEST_FILTER_SQL}
       GROUP BY r.session_id, r.turn_id, r.tool_name
       ORDER BY count DESC, tool ASC`,
    )
    .all(JSON.stringify(turns.map((t) => [t.session_id, t.turn_id]))) as Array<{
      session_id: string; turn_id: string; tool: string; count: number;
    }>;
  for (const r of rows) {
    const k = `${r.session_id}\u0000${r.turn_id}`;
    const list = out.get(k) ?? [];
    list.push({ tool: r.tool, count: r.count });
    out.set(k, list);
  }
  return out;
}
