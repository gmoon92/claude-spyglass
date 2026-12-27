/**
 * hub-measure — 허브 실측용 집계(읽기 전용, 원문 없이 숫자와 이름만).
 *
 * 책임:
 *  - getToolResultStats: PostToolBatch 이벤트에서 도구별·Bash 명령별 호출 수와 결과 바이트(이미지·문서 제외).
 *  - getInstructionLoadStats: InstructionsLoaded 이벤트를 지침 파일 × hub_role × cwd 로 나눈 주입 횟수와 바이트.
 *
 * ⚠ payload 를 모두 풀어야 해서 7일이면 수 초가 걸린다. 메인 스레드에서 부르지 않는다 — docs-health Worker 가 부른다
 *   (server docs-health/compute-worker.ts). 읽기 트랜잭션이 WAL 정리를 오래 막지 않게 CHUNK 행씩 끊어 읽는다.
 *
 * 한계: Hot 테이블만 읽는다. 기간에 아카이브로 옮긴 행이 있으면 archived_rows_skipped 가 true 다.
 *
 * 외부 노출: getToolResultStats, getInstructionLoadStats
 */

import type { Database } from 'bun:sqlite';
import { archiveHasRowsInRange } from '../archive/archive-index';
import { getActiveKey } from '../runtime/encryption';
import { decodeText } from '../payload-codec';
import { bashCommandKey } from './bash-command-key';
import { parseInstructionBlocks } from './instruction-footprint';
import { loadSystemReminderTexts } from './system-reminder';

const CHUNK = 500;
/** 응답에 싣는 Bash 명령·지침 행 수 상한. 넘친 만큼은 합계로만 준다. */
export const MEASURE_MAX_ROWS = 500;

export interface MeasureQuery {
  /** 기간(ms, 둘 다 포함). */
  from: number;
  to: number;
  /** 이 폴더와 그 아래만. 폴더 경계로 비교한다(`/hub` 는 `/hub2` 를 포함하지 않는다). */
  cwdPrefix?: string;
  /** 뺄 폴더(그 아래 포함). */
  excludePrefixes?: string[];
  /** 거르고 묶는 기준 폴더 — 세션이 시작한 폴더(기본) 또는 이벤트가 난 폴더. */
  cwdBy: 'session_start' | 'event';
}

interface EventRow {
  id: number;
  session_id: string;
  cwd: string | null;
  timestamp: number;
  payload: string;
  payload_algo: string | null;
}

const isUnder = (path: string, prefix: string): boolean => {
  const base = prefix.replace(/\/+$/, '');
  return path === base || path.startsWith(`${base}/`);
};

/** 세션 → 처음 시작한 폴더. compact·resume 의 SessionStart 가 아니라 가장 이른 것을 쓴다. */
function sessionStartCwds(db: Database): Map<string, string> {
  const rows = db.query(
    `SELECT session_id, cwd FROM claude_events WHERE event_type = 'SessionStart' AND cwd IS NOT NULL ORDER BY timestamp, id`,
  ).all() as Array<{ session_id: string; cwd: string }>;
  const out = new Map<string, string>();
  for (const r of rows) if (!out.has(r.session_id)) out.set(r.session_id, r.cwd);
  return out;
}

/** 조건에 맞는 이벤트의 payload 를 하나씩 풀어 준다. cwd 로 빠지는 행은 풀지 않는다. */
function* scanEvents(db: Database, eventType: string, q: MeasureQuery): Generator<{ row: EventRow; cwd: string | null; payload: any }> {
  const starts = q.cwdBy === 'session_start' ? sessionStartCwds(db) : null;
  const key = getActiveKey();
  const stmt = db.query(`
    SELECT id, session_id, cwd, timestamp, payload, payload_algo FROM claude_events
    WHERE event_type = ? AND timestamp <= ? AND (timestamp, id) > (?, ?)
    ORDER BY timestamp, id LIMIT ${CHUNK}`);
  let ts = q.from;
  let id = -1;
  for (;;) {
    const rows = stmt.all(eventType, q.to, ts, id) as EventRow[];
    for (const row of rows) {
      // SessionStart 를 못 받은 세션은 이벤트 폴더로 본다.
      const cwd = starts?.get(row.session_id) ?? row.cwd;
      if (q.cwdPrefix && !(cwd && isUnder(cwd, q.cwdPrefix))) continue;
      if (cwd && q.excludePrefixes?.some((p) => isUnder(cwd, p))) continue;
      let payload: unknown;
      try {
        payload = JSON.parse(decodeText(row.payload, row.payload_algo, key) ?? '');
      } catch {
        continue;
      }
      if (payload && typeof payload === 'object') yield { row, cwd, payload };
    }
    if (rows.length < CHUNK) return;
    ({ timestamp: ts, id } = rows[rows.length - 1]);
  }
}

const skippedArchive = (db: Database, q: MeasureQuery): boolean => archiveHasRowsInRange(db, 'claude_events', q.from, q.to + 1);

// =============================================================================
// ① 도구 결과 바이트
// =============================================================================

export interface SingleCallTokens {
  /** 도구 호출이 이것 하나뿐인 응답 수(토큰을 정확히 읽은 것만). */
  responses: number;
  input: number;
  cache_read: number;
  cache_creation: number;
  output: number;
}

export interface ToolResultRow {
  name: string;
  calls: number;
  result_bytes: number;
  max_result_bytes: number;
  /** 바이트에 넣지 않은 이미지·문서(base64) 조각 수. */
  media_blocks: number;
  /** 호출이 하나뿐인 응답의 토큰 합 — 그 호출을 만든 응답의 값이다. */
  single_call: SingleCallTokens;
}

export interface ToolResultStats {
  sessions: number;
  batches: number;
  calls: number;
  result_bytes: number;
  tools: ToolResultRow[];
  bash_commands: ToolResultRow[];
  /** 상한을 넘어 bash_commands 에 싣지 않은 이름 수와 그 합. */
  bash_commands_omitted: { names: number; calls: number; result_bytes: number };
  archived_rows_skipped: boolean;
}

interface ResponseTokens { input: number; output: number; cache_creation: number; cache_read: number }

/**
 * 도구 호출 id → 그 호출을 만든 응답의 토큰. 호출이 하나뿐인 응답만 담는다.
 * 같은 응답의 호출은 api_request_id 로, 없으면 (세션, 토큰 4값)으로 묶는다.
 */
function singleCallTokens(db: Database, q: MeasureQuery): Map<string, ResponseTokens> {
  const MARGIN_MS = 10 * 60 * 1000; // 배치 이벤트와 요청 행의 시각 차이
  const rows = db.query(`
    SELECT tool_use_id, session_id, api_request_id, tokens_input AS input, tokens_output AS output,
           cache_creation_tokens AS cache_creation, cache_read_tokens AS cache_read
    FROM requests
    WHERE type = 'tool_call' AND event_type = 'tool' AND timestamp >= ? AND timestamp <= ?
      AND tool_use_id IS NOT NULL AND tokens_confidence = 'high'`,
  ).all(q.from - MARGIN_MS, q.to + MARGIN_MS) as Array<ResponseTokens & { tool_use_id: string; session_id: string; api_request_id: string | null }>;
  const byResponse = new Map<string, { id: string; tokens: ResponseTokens } | null>();
  for (const { tool_use_id, session_id, api_request_id, ...tokens } of rows) {
    if (tokens.input + tokens.output + tokens.cache_creation + tokens.cache_read === 0) continue;
    const key = api_request_id ?? `${session_id}|${tokens.input}|${tokens.output}|${tokens.cache_creation}|${tokens.cache_read}`;
    byResponse.set(key, byResponse.has(key) ? null : { id: tool_use_id, tokens });
  }
  const out = new Map<string, ResponseTokens>();
  for (const v of byResponse.values()) if (v) out.set(v.id, v.tokens);
  return out;
}

/** 모델에 실린 결과의 바이트. 이미지·문서 조각은 세지 않고 개수만 돌려준다. */
function resultSize(response: unknown): { bytes: number; media: number } {
  if (response == null) return { bytes: 0, media: 0 };
  if (typeof response === 'string') return { bytes: Buffer.byteLength(response), media: 0 };
  if (!Array.isArray(response)) return { bytes: Buffer.byteLength(JSON.stringify(response)), media: 0 };
  let bytes = 0;
  let media = 0;
  for (const block of response) {
    if (block?.type === 'image' || block?.type === 'document') media++;
    else bytes += Buffer.byteLength(typeof block?.text === 'string' ? block.text : JSON.stringify(block) ?? '');
  }
  return { bytes, media };
}

export function getToolResultStats(db: Database, q: MeasureQuery): ToolResultStats {
  const tokensOf = singleCallTokens(db, q);
  const tools = new Map<string, ToolResultRow>();
  const commands = new Map<string, ToolResultRow>();
  const sessions = new Set<string>();
  let batches = 0;
  let calls = 0;
  let resultBytes = 0;

  const add = (map: Map<string, ToolResultRow>, name: string, size: { bytes: number; media: number }, tokens?: ResponseTokens): void => {
    let r = map.get(name);
    if (!r) {
      r = {
        name, calls: 0, result_bytes: 0, max_result_bytes: 0, media_blocks: 0,
        single_call: { responses: 0, input: 0, cache_read: 0, cache_creation: 0, output: 0 },
      };
      map.set(name, r);
    }
    r.calls++;
    r.result_bytes += size.bytes;
    r.max_result_bytes = Math.max(r.max_result_bytes, size.bytes);
    r.media_blocks += size.media;
    if (!tokens) return;
    r.single_call.responses++;
    r.single_call.input += tokens.input;
    r.single_call.cache_read += tokens.cache_read;
    r.single_call.cache_creation += tokens.cache_creation;
    r.single_call.output += tokens.output;
  };

  for (const { row, payload } of scanEvents(db, 'PostToolBatch', q)) {
    if (!Array.isArray(payload.tool_calls)) continue;
    batches++;
    sessions.add(row.session_id);
    for (const c of payload.tool_calls) {
      if (typeof c?.tool_name !== 'string') continue;
      const size = resultSize(c.tool_response);
      const tokens = payload.tool_calls.length === 1 ? tokensOf.get(c.tool_use_id) : undefined;
      calls++;
      resultBytes += size.bytes;
      add(tools, c.tool_name, size, tokens);
      if (c.tool_name === 'Bash') add(commands, bashCommandKey(String(c.tool_input?.command ?? '')), size, tokens);
    }
  }

  const sorted = (m: Map<string, ToolResultRow>) =>
    [...m.values()].sort((a, b) => b.result_bytes - a.result_bytes || b.calls - a.calls || a.name.localeCompare(b.name));
  const allCommands = sorted(commands);
  const omitted = allCommands.slice(MEASURE_MAX_ROWS);
  return {
    sessions: sessions.size,
    batches,
    calls,
    result_bytes: resultBytes,
    tools: sorted(tools),
    bash_commands: allCommands.slice(0, MEASURE_MAX_ROWS),
    bash_commands_omitted: {
      names: omitted.length,
      calls: omitted.reduce((s, r) => s + r.calls, 0),
      result_bytes: omitted.reduce((s, r) => s + r.result_bytes, 0),
    },
    archived_rows_skipped: skippedArchive(db, q),
  };
}

// =============================================================================
// ② 지침 주입
// =============================================================================

export interface InstructionLoadRow {
  file_path: string;
  /** 세션 태그 그대로 — 태그가 없으면 null(메인이라는 뜻이 아니다). */
  hub_role: string | null;
  cwd: string | null;
  loads: number;
  by_reason: Record<string, number>;
  sessions: number;
  /** 이 파일이 한 번 실릴 때의 바이트 — 기간 안 표본 세션 전체의 평균(역할·폴더로 나누지 않는다). 표본에 없으면 null. */
  avg_bytes: number | null;
  /** avg_bytes 를 낸 표본 세션 수. */
  sampled_sessions: number;
  /** loads × avg_bytes. avg_bytes 가 null 이면 null. */
  est_bytes: number | null;
}

export interface InstructionLoadStats {
  sessions: number;
  loads: number;
  files: number;
  /** 바이트를 아는 주입의 추정 합. 모르는 것은 unknown_bytes 에 따로 센다. */
  est_bytes: number;
  unknown_bytes: { files: number; loads: number };
  sampled_sessions: number;
  rows: InstructionLoadRow[];
  /** 상한을 넘어 rows 에 싣지 않은 행 수(위 합계에는 들어 있다). */
  rows_omitted: number;
  archived_rows_skipped: boolean;
}

/** 기간 안 세션마다 마지막 요청의 reminder 하나를 표본으로 파일별 실제 주입 바이트를 모은다. */
function sampleInstructionBytes(db: Database, q: MeasureQuery): { sessions: number; files: Map<string, { bytes: number; blocks: number; sessions: number }> } {
  const latest = db.query(`
    SELECT session_id, MAX(timestamp) AS ts, system_reminder_ref AS ref FROM proxy_requests
    WHERE system_reminder_ref IS NOT NULL AND session_id IS NOT NULL AND timestamp >= ? AND timestamp <= ?
    GROUP BY session_id`,
  ).all(q.from, q.to) as Array<{ session_id: string; ref: number }>;
  const files = new Map<string, { bytes: number; blocks: number; sessions: number }>();
  let sessions = 0;
  for (const { ref } of latest) {
    const text = loadSystemReminderTexts(db, [ref]).get(ref);
    if (text === undefined) continue; // 참조가 정리로 사라진 경우
    sessions++;
    const seen = new Set<string>();
    for (const b of parseInstructionBlocks(text)) {
      const f = files.get(b.file_path) ?? { bytes: 0, blocks: 0, sessions: 0 };
      f.bytes += b.bytes;
      f.blocks++;
      if (!seen.has(b.file_path)) f.sessions++;
      seen.add(b.file_path);
      files.set(b.file_path, f);
    }
  }
  return { sessions, files };
}

export function getInstructionLoadStats(db: Database, q: MeasureQuery): InstructionLoadStats {
  const roles = new Map(
    (db.query('SELECT id, hub_role FROM sessions WHERE hub_role IS NOT NULL').all() as Array<{ id: string; hub_role: string }>)
      .map((s) => [s.id, s.hub_role]),
  );
  const groups = new Map<string, { file_path: string; hub_role: string | null; cwd: string | null; loads: number; by_reason: Record<string, number>; sessions: Set<string> }>();
  const sessions = new Set<string>();
  let loads = 0;
  for (const { row, cwd, payload } of scanEvents(db, 'InstructionsLoaded', q)) {
    if (typeof payload.file_path !== 'string') continue;
    const role = roles.get(row.session_id) ?? null;
    const key = JSON.stringify([payload.file_path, role, cwd]);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { file_path: payload.file_path, hub_role: role, cwd, loads: 0, by_reason: {}, sessions: new Set() }));
    const reason = typeof payload.load_reason === 'string' ? payload.load_reason : 'unknown';
    g.loads++;
    g.by_reason[reason] = (g.by_reason[reason] ?? 0) + 1;
    g.sessions.add(row.session_id);
    sessions.add(row.session_id);
    loads++;
  }

  const sample = sampleInstructionBytes(db, q);
  const rows = [...groups.values()].map((g): InstructionLoadRow => {
    const s = sample.files.get(g.file_path);
    const avg = s ? Math.round(s.bytes / s.blocks) : null;
    return { ...g, sessions: g.sessions.size, avg_bytes: avg, sampled_sessions: s?.sessions ?? 0, est_bytes: avg === null ? null : avg * g.loads };
  }).sort((a, b) => (b.est_bytes ?? -1) - (a.est_bytes ?? -1) || b.loads - a.loads || a.file_path.localeCompare(b.file_path));
  const unknown = rows.filter((r) => r.avg_bytes === null);
  return {
    sessions: sessions.size,
    loads,
    files: new Set(rows.map((r) => r.file_path)).size,
    est_bytes: rows.reduce((s, r) => s + (r.est_bytes ?? 0), 0),
    unknown_bytes: { files: new Set(unknown.map((r) => r.file_path)).size, loads: unknown.reduce((s, r) => s + r.loads, 0) },
    sampled_sessions: sample.sessions,
    rows: rows.slice(0, MEASURE_MAX_ROWS),
    rows_omitted: Math.max(0, rows.length - MEASURE_MAX_ROWS),
    archived_rows_skipped: skippedArchive(db, q),
  };
}
