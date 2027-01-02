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
import { listForkedCalls } from '../forked-skills';
import { projectNameIn } from '../project-alias';
import { modelInvocationDisabledSql } from '../meta-document';

/** Bash tool_detail 이 잘리는 길이(server hook/tool-detail.ts 의 slice(0, 80)). */
export const BASH_DETAIL_MAX = 80;

export interface HitRateRange {
  fromTs: number;
  toTs: number;
  /** 세션 project_name(별칭 포함)으로 좁힌다. */
  project?: string;
  /** 세션 하나로 좁힌다 — 턴별 놓침의 실시간 구간(server hit-rate/session-misses). requests(session_id, …) 색인을 탄다. */
  sessionId?: string;
}

export interface HitRatePromptRow {
  session_id: string;
  turn_id: string;
  timestamp: number;
  /** 프롬프트 원문(payload 의 prompt, 없으면 preview). 출처가 저장된 행은 풀지 않아 null, 못 읽어도 null. */
  text: string | null;
  /** DF3 가 저장한 출처(human·auto·unknown). 미분류면 null. */
  stored_origin: string | null;
  /** 사람이 치지 않은 새 지시의 종류(097 peer·scheduled). 아니면 null. */
  stored_instruction: string | null;
  /** 저장된 직접 호출 이름(선행 `/` 없음). 없으면 null. */
  slash_command: string | null;
}

export interface HitRateSkillRow {
  session_id: string;
  turn_id: string;
  name: string;
  /** 호출 시각(ms) — 지침 적용 중 판정(앞서 부른 뒤 압축이 있었나)에 쓴다. */
  timestamp: number;
  /** 갈라 실행됐다. 부른 것은 맞지만 글이 그 대화에 실리지 않아 뒤 차례의 근거가 아니다. */
  forked?: true;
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
  /**
   * 원문 명령(requests.tool_command, Migration 082) — payload 를 읽지 않고 서명을 다 본다. 앞 TOOL_COMMAND_MAX 자.
   * null = 082 이전 행(채우기 전)·채우기에서 원문을 못 구함·풀 수 없음 — 호출처는 payload 로 돌아간다.
   */
  command: string | null;
}

export interface HitRateEvents {
  prompts: HitRatePromptRow[];
  skills: HitRateSkillRow[];
  bash: HitRateBashRow[];
  /** 판정에 쓰지 않는 Bash 행: 끝나지 않았거나 어느 요청의 것인지 모른다. 돌린 명령을 모두 볼 때만 쓴다. */
  other_bash: Array<Omit<HitRateBashRow, 'turn_id'>>;
  /** 원문을 푼 프롬프트 행 수 — 출처가 저장된 행은 풀지 않는다(콜드 응답 시간 진단). */
  decoded_prompts: number;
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

/**
 * 기간·프로젝트·세션 조건 — requests 별칭 r, sessions 별칭 s.
 * timeIndexed=false 면 시각 조건에 `+` 를 붙여 시각 인덱스를 못 쓰게 한다 — 다른 조건의 부분 인덱스를 타게 할 때.
 */
function whereRange(db: Database, range: HitRateRange, timeIndexed = true): { sql: string; params: (string | number)[] } {
  const ts = timeIndexed ? 'r.timestamp' : '+r.timestamp';
  const conds = [`${ts} >= ?`, `${ts} <= ?`];
  const params: (string | number)[] = [range.fromTs, range.toTs];
  if (range.project) {
    const m = projectNameIn(db, 's.project_name', range.project);
    conds.push(m.sql);
    params.push(...m.params);
  }
  if (range.sessionId) {
    conds.push('r.session_id = ?');
    params.push(range.sessionId);
  }
  return { sql: conds.join(' AND '), params };
}

/** 기간 안에 갈라 실행된(forked) 스킬. 차례를 모르는 것은 묶음에 넣을 수 없어 뺀다. */
export const forkedSkills = (db: Database, range: HitRateRange): HitRateSkillRow[] =>
  listForkedCalls(db, range).flatMap(({ session_id, turn_id, name, called_at }) => (turn_id === null ? [] : [{ session_id, turn_id, name, timestamp: called_at, forked: true as const }]));

/** 기간 안의 프롬프트·Skill·Bash 사건. 시간 오름차순이고, 갈라 실행된 스킬은 맨 뒤에 있다. */
export function listHitRateEvents(db: Database, range: HitRateRange): HitRateEvents {
  const key = getActiveKey();
  const w = whereRange(db, range);
  const join = range.project ? 'JOIN sessions s ON s.id = r.session_id' : '';

  // 출처(078)가 저장된 행은 원문이 필요 없다 — 출처는 저장값, 직접 호출은 저장된 slash_command(DF4)를 쓴다.
  // 그래서 payload·preview 를 SQL 에서부터 가져오지 않는다(콜드 계산에서 프롬프트 풀기가 1.3s 를 먹었다).
  // 미분류(NULL — 4.17 이전·배경 채우기 전) 행만 지금처럼 풀어 서버가 같은 분류기로 본다.
  const promptRows = db
    .query(
      `SELECT r.session_id, r.turn_id, r.timestamp, r.prompt_origin AS stored_origin, r.prompt_instruction AS stored_instruction, r.slash_command,
              CASE WHEN r.prompt_origin IS NULL THEN p.payload END AS payload,
              CASE WHEN r.prompt_origin IS NULL THEN p.payload_algo END AS payload_algo,
              CASE WHEN r.prompt_origin IS NULL THEN r.preview END AS preview,
              CASE WHEN r.prompt_origin IS NULL THEN r.preview_algo END AS preview_algo
       FROM requests r ${join}
       LEFT JOIN request_payloads p ON r.prompt_origin IS NULL AND p.request_id = r.id
       WHERE r.type = 'prompt' AND r.turn_id IS NOT NULL AND ${w.sql}
       ORDER BY r.timestamp ASC, r.id ASC`,
    )
    .all(...w.params) as Array<{
      session_id: string; turn_id: string; timestamp: number; stored_origin: string | null; stored_instruction: string | null; slash_command: string | null;
      payload: string | null; payload_algo: string | null; preview: string | null; preview_algo: string | null;
    }>;
  let decodedPrompts = 0;
  const prompts = promptRows.map((r) => {
    if (r.stored_origin !== null) {
      return {
        session_id: r.session_id, turn_id: r.turn_id, timestamp: r.timestamp, text: null,
        stored_origin: r.stored_origin, stored_instruction: r.stored_instruction, slash_command: r.slash_command,
      };
    }
    decodedPrompts += 1;
    const fromPayload = hookField(safeDecode(r.payload, r.payload_algo, key), (j) => j.prompt);
    const text = typeof fromPayload === 'string' ? fromPayload : safeDecode(r.preview, r.preview_algo, key);
    return {
      session_id: r.session_id, turn_id: r.turn_id, timestamp: r.timestamp, text,
      stored_origin: r.stored_origin, stored_instruction: r.stored_instruction, slash_command: r.slash_command,
    };
  });

  // 부분 인덱스 idx_requests_meta_doc(tool_name IN ('Agent', 'Skill'))를 타게 한다(match-inputs listMatchCalls 와 같은 이유) —
  // 시각 인덱스로 가면 기간 안 모든 요청을 훑는다. 세션 하나로 좁힌 조회는 세션 인덱스가 더 좁다.
  const viaSkillIndex = !range.sessionId;
  const ws = whereRange(db, range, !viaSkillIndex);
  const skills = db
    .query(
      `SELECT r.session_id, r.turn_id, r.tool_detail AS name, r.timestamp
       FROM requests r ${join}
       WHERE r.tool_name = 'Skill' ${viaSkillIndex ? "AND r.tool_name IN ('Agent', 'Skill')" : ''}
         AND r.tool_detail IS NOT NULL AND r.turn_id IS NOT NULL AND ${ACTIVE_REQUEST_FILTER_SQL} AND ${ws.sql}
       ORDER BY r.timestamp ASC, r.id ASC`,
    )
    .all(...ws.params) as HitRateSkillRow[];
  skills.push(...forkedSkills(db, range));

  const bashRows = (
    db
      .query(
        `SELECT r.id, r.session_id, r.turn_id, r.timestamp, COALESCE(r.tool_detail, '') AS detail, r.tool_command, r.tool_command_algo,
                (r.turn_id IS NOT NULL AND r.tool_detail IS NOT NULL AND ${ACTIVE_REQUEST_FILTER_SQL}) AS judged
         FROM requests r ${join}
         WHERE r.tool_name = 'Bash' AND ${w.sql}
         ORDER BY r.timestamp ASC, r.id ASC`,
      )
      .all(...w.params) as Array<Omit<HitRateBashRow, 'truncated' | 'command'> & { tool_command: string | null; tool_command_algo: string | null; judged: number }>
  ).map(({ tool_command, tool_command_algo, ...r }) => ({
    ...r,
    truncated: r.detail.length >= BASH_DETAIL_MAX,
    // '' = 채우기에서 원문을 못 구한 표지 → null(payload 로 돌아감)
    command: tool_command ? safeDecode(tool_command, tool_command_algo, key) : null,
  }));

  const bash: HitRateBashRow[] = [];
  const other_bash: HitRateEvents['other_bash'] = [];
  for (const { judged, ...r } of bashRows) (judged === 1 ? bash : other_bash).push(r);

  return { prompts, skills, bash, other_bash, decoded_prompts: decodedPrompts };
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
