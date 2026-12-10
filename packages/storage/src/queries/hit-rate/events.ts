/**
 * queries/hit-rate/events.ts — 규칙 기반 놓침 판정(HR2)에 쓰는 사건 읽기
 *
 * 책임: 기간·프로젝트 안의 프롬프트(턴 출처용 원문)·Skill 호출·Bash 호출을 읽고, 고른 Bash 행만 payload 를 풀어
 *   원문 명령과 cwd 를 준다. 판정(묶음·규칙 대조)은 server `hit-rate/judge.ts` 가 한다. 저장하지 않는다(ADR-009 5).
 *
 * - Bash `tool_detail` 은 앞 80자뿐이다(server `hook/tool-detail.ts`). 잘린 행의 원문과 cwd 는 훅 payload 안에 있다.
 * - 턴 출처: DF3 의 `requests.prompt_origin`(078, NULL = 미분류 — 서버가 같은 분류기로 원문을 본다)과
 *   직접 호출 `requests.slash_command` 를 함께 준다.
 * - turn_id 가 없는 행은 묶음에 넣을 수 없어 뺀다. 턴 조인은 (session_id, turn_id) 인덱스(047)를 탄다.
 *
 * 호출자: server `hit-rate/service.ts` (GET /api/docs-health)
 */

import type { Database } from 'bun:sqlite';
import { decodeText } from '../../payload-codec';
import { getActiveKey } from '../../runtime/encryption';
import { ACTIVE_REQUEST_FILTER_SQL } from '../request/read';
import { projectNameIn } from '../project-alias';
import { modelInvocationDisabledSql } from '../meta-document';

/** Bash tool_detail 이 잘리는 길이(server hook/tool-detail.ts 의 slice(0, 80)). */
export const BASH_DETAIL_MAX = 80;

export interface HitRateRange {
  fromTs: number;
  toTs: number;
  /** 세션 project_name(별칭 포함)으로 좁힌다. */
  project?: string;
}

export interface HitRatePromptRow {
  session_id: string;
  turn_id: string;
  timestamp: number;
  /** 프롬프트 원문(payload 의 prompt, 없으면 preview). 둘 다 못 읽으면 null. */
  text: string | null;
  /** DF3 가 저장한 출처(human·auto·unknown). 미분류면 null. */
  stored_origin: string | null;
  /** 저장된 직접 호출 이름(선행 `/` 없음). 없으면 null. */
  slash_command: string | null;
}

export interface HitRateSkillRow {
  session_id: string;
  turn_id: string;
  name: string;
  /** 호출 시각(ms) — 지침 적용 중 판정(앞서 부른 뒤 압축이 있었나)에 쓴다. */
  timestamp: number;
}

export interface HitRateBashRow {
  id: string;
  session_id: string;
  turn_id: string;
  timestamp: number;
  /** 앞 80자. */
  detail: string;
  /** detail 이 잘렸나(원문을 풀어야 서명을 다 볼 수 있다). */
  truncated: boolean;
}

export interface HitRateEvents {
  prompts: HitRatePromptRow[];
  skills: HitRateSkillRow[];
  bash: HitRateBashRow[];
}

function safeDecode(value: string | null, algo: string | null, key: Buffer | null): string | null {
  try {
    return decodeText(value, algo, key);
  } catch {
    return null;
  }
}

function hookField(payloadText: string | null, pick: (j: Record<string, unknown>) => unknown): unknown {
  if (!payloadText) return undefined;
  try {
    return pick(JSON.parse(payloadText) as Record<string, unknown>);
  } catch {
    return undefined;
  }
}

/** 기간·프로젝트 조건 — requests 별칭 r, sessions 별칭 s. */
function whereRange(db: Database, range: HitRateRange): { sql: string; params: (string | number)[] } {
  const conds = ['r.turn_id IS NOT NULL', 'r.timestamp >= ?', 'r.timestamp <= ?'];
  const params: (string | number)[] = [range.fromTs, range.toTs];
  if (range.project) {
    const m = projectNameIn(db, 's.project_name', range.project);
    conds.push(m.sql);
    params.push(...m.params);
  }
  return { sql: conds.join(' AND '), params };
}

/** 기간 안의 프롬프트·Skill·Bash 사건. 시간 오름차순. */
export function listHitRateEvents(db: Database, range: HitRateRange): HitRateEvents {
  const key = getActiveKey();
  const w = whereRange(db, range);
  const join = range.project ? 'JOIN sessions s ON s.id = r.session_id' : '';

  const promptRows = db
    .query(
      `SELECT r.session_id, r.turn_id, r.timestamp, r.prompt_origin AS stored_origin, r.slash_command,
              p.payload, p.payload_algo, r.preview, r.preview_algo
       FROM requests r ${join}
       LEFT JOIN request_payloads p ON p.request_id = r.id
       WHERE r.type = 'prompt' AND ${w.sql}
       ORDER BY r.timestamp ASC, r.id ASC`,
    )
    .all(...w.params) as Array<{
      session_id: string; turn_id: string; timestamp: number; stored_origin: string | null; slash_command: string | null;
      payload: string | null; payload_algo: string | null; preview: string | null; preview_algo: string | null;
    }>;
  const prompts = promptRows.map((r) => {
    const fromPayload = hookField(safeDecode(r.payload, r.payload_algo, key), (j) => j.prompt);
    const text = typeof fromPayload === 'string' ? fromPayload : safeDecode(r.preview, r.preview_algo, key);
    return {
      session_id: r.session_id, turn_id: r.turn_id, timestamp: r.timestamp, text,
      stored_origin: r.stored_origin, slash_command: r.slash_command,
    };
  });

  const skills = db
    .query(
      `SELECT r.session_id, r.turn_id, r.tool_detail AS name, r.timestamp
       FROM requests r ${join}
       WHERE r.tool_name = 'Skill' AND r.tool_detail IS NOT NULL AND ${ACTIVE_REQUEST_FILTER_SQL} AND ${w.sql}
       ORDER BY r.timestamp ASC, r.id ASC`,
    )
    .all(...w.params) as HitRateSkillRow[];

  const bash = (
    db
      .query(
        `SELECT r.id, r.session_id, r.turn_id, r.timestamp, r.tool_detail AS detail
         FROM requests r ${join}
         WHERE r.tool_name = 'Bash' AND r.tool_detail IS NOT NULL AND ${ACTIVE_REQUEST_FILTER_SQL} AND ${w.sql}
         ORDER BY r.timestamp ASC, r.id ASC`,
      )
      .all(...w.params) as Array<Omit<HitRateBashRow, 'truncated'>>
  ).map((r) => ({ ...r, truncated: r.detail.length >= BASH_DETAIL_MAX }));

  return { prompts, skills, bash };
}

/** 고른 Bash 행의 원문 명령·cwd. payload 가 없거나 못 풀면 그 id 는 지도에 없다. */
export function loadBashCommands(db: Database, ids: string[]): Map<string, { command: string | null; cwd: string | null }> {
  const out = new Map<string, { command: string | null; cwd: string | null }>();
  if (ids.length === 0) return out;
  const key = getActiveKey();
  const stmt = db.query(`SELECT payload, payload_algo FROM request_payloads WHERE request_id = ?`);
  for (const id of ids) {
    const row = stmt.get(id) as { payload: string | null; payload_algo: string | null } | null;
    if (!row?.payload) continue;
    const text = safeDecode(row.payload, row.payload_algo, key);
    const command = hookField(text, (j) => (j.tool_input as { command?: unknown } | undefined)?.command);
    const cwd = hookField(text, (j) => j.cwd);
    if (command === undefined && cwd === undefined) continue;
    out.set(id, {
      command: typeof command === 'string' ? command : null,
      cwd: typeof cwd === 'string' ? cwd : null,
    });
  }
  return out;
}

/** 규칙 파일(CLAUDE.md·rules)을 찾을 뿌리 — 카탈로그가 본 프로젝트 루트와 사용자 ~/.claude. */
export function listRuleRoots(db: Database): Array<{ source: 'projectSettings' | 'userSettings'; root: string }> {
  return db
    .query(
      `SELECT DISTINCT source, source_root AS root FROM meta_documents
       WHERE deleted_at IS NULL AND source_root IS NOT NULL AND source IN ('projectSettings', 'userSettings')
       ORDER BY source ASC, source_root ASC`,
    )
    .all() as Array<{ source: 'projectSettings' | 'userSettings'; root: string }>;
}

/**
 * 자동 호출 대상이 아닌 문서 이름 — 같은 이름의 활성 파일이 **모두** `disable-model-invocation: true` 일 때만.
 * 한 곳이라도 모델이 부를 수 있으면 그 이름의 놓침은 센다(규칙은 이름으로 걸린다). 5.1 기획 K2.
 */
export function listManualOnlyDocNames(db: Database): Set<string> {
  const rows = db.query(
    `SELECT name FROM meta_documents
      WHERE deleted_at IS NULL
      GROUP BY name
     HAVING MIN(CASE WHEN ${modelInvocationDisabledSql('meta_documents')} THEN 1 ELSE 0 END) = 1`,
  ).all() as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

/** 카탈로그의 스킬·에이전트·명령 이름 — 규칙 추출에서 백틱 이름을 명령으로 오인하지 않게 한다. */
export function listMetaDocNames(db: Database): Set<string> {
  const rows = db.query(`SELECT DISTINCT name FROM meta_documents WHERE deleted_at IS NULL`).all() as { name: string }[];
  return new Set(rows.map((r) => r.name));
}
