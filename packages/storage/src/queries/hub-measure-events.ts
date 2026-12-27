/**
 * hub-measure-events — 허브 실측용 목록(한 건씩)의 읽기. 집계는 hub-measure.ts.
 *
 * 책임:
 *  - getHookBlockStats: PreToolUse 훅이 막은 도구 호출의 훅 이름·도구·시각·세션.
 *  - scanPrompts·listInsertedTexts: 프롬프트 종류 판정(server hub-measure/human-prompts)의 재료. 원문을 주므로 응답에 싣지 않는다.
 *
 * ⚠ payload 를 풀어야 해서 느리다. 메인 스레드에서 부르지 않는다 — docs-health Worker 가 부른다.
 * 한계: Hot 테이블만 읽는다. 기간에 아카이브로 옮긴 행이 있으면 archived_rows_skipped(promptsArchived)가 true 다.
 *
 * 외부 노출: getHookBlockStats, scanPrompts, listInsertedTexts, promptsArchived, MEASURE_MAX_EVENTS
 */
import type { Database } from 'bun:sqlite';
import { archiveHasRowsInRange } from '../archive/archive-index';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import { bashCommandKey } from './bash-command-key';
import { inFolders, type MeasureQuery, scanEvents, sessionStartCwds } from './hub-measure';

/** 목록의 행 수 상한. 넘친 만큼은 합계로만 준다. */
export const MEASURE_MAX_EVENTS = 5_000;
const CHUNK = 500;

/** 세션 → 허브 역할 태그. 태그가 없는 세션은 들어 있지 않다. */
const hubRoles = (db: Database): Map<string, string> => new Map(
  (db.query('SELECT id, hub_role FROM sessions WHERE hub_role IS NOT NULL').all() as Array<{ id: string; hub_role: string }>)
    .map((s) => [s.id, s.hub_role]),
);

function parsePayload(payload: string | null, algo: string | null, key: Buffer | null): any {
  try {
    return JSON.parse(decodeText(payload, algo, key) ?? '');
  } catch {
    return null;
  }
}

// =============================================================================
// ① 훅이 막은 도구 호출
// =============================================================================

export interface HookBlockRow {
  /** 그 호출이 든 도구 묶음이 끝난 시각 — 막힌 순간보다 늦을 수 있다. */
  at: number;
  session_id: string;
  hub_role: string | null;
  /** 막은 훅의 스크립트 이름(bashCommandKey 규칙). */
  hook: string;
  tool: string;
}

export interface HookBlockStats {
  blocks: number;
  sessions: number;
  by_hook: Array<{ hook: string; tool: string; blocks: number; sessions: number }>;
  /** 오래된 순. */
  rows: HookBlockRow[];
  /** true 면 rows 뒤가 잘렸다(위 합계에는 들어 있다). */
  truncated: boolean;
  archived_rows_skipped: boolean;
}

/**
 * PreToolUse 훅이 막은 호출. Claude Code 는 막힌 호출의 결과로 `PreToolUse:<도구> hook error: [<훅 명령>]: <이유>` 를 모델에 준다.
 * 결과가 그 글로 시작할 때만 센다 — 출력 안에 그 말이 들어 있는 호출은 아니다.
 * 세지 못하는 것: Stop·UserPromptSubmit·PostToolUse 훅의 차단과 훅 시간 초과. 이벤트에 훅 이름이 남지 않는다.
 */
export function getHookBlockStats(db: Database, q: MeasureQuery): HookBlockStats {
  const roles = hubRoles(db);
  const groups = new Map<string, { hook: string; tool: string; blocks: number; sessions: Set<string> }>();
  const sessions = new Set<string>();
  const rows: HookBlockRow[] = [];
  let blocks = 0;
  for (const { row, payload } of scanEvents(db, 'PostToolBatch', q)) {
    if (!Array.isArray(payload.tool_calls)) continue;
    for (const c of payload.tool_calls) {
      const head = `PreToolUse:${c?.tool_name} hook error: [`;
      if (typeof c?.tool_response !== 'string' || !c.tool_response.startsWith(head)) continue;
      const end = c.tool_response.indexOf(']: ', head.length);
      const hook = bashCommandKey(c.tool_response.slice(head.length, end < 0 ? undefined : end));
      const key = JSON.stringify([hook, c.tool_name]);
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { hook, tool: c.tool_name, blocks: 0, sessions: new Set() }));
      g.blocks++;
      g.sessions.add(row.session_id);
      sessions.add(row.session_id);
      blocks++;
      if (rows.length < MEASURE_MAX_EVENTS) {
        rows.push({ at: row.timestamp, session_id: row.session_id, hub_role: roles.get(row.session_id) ?? null, hook, tool: c.tool_name });
      }
    }
  }
  return {
    blocks,
    sessions: sessions.size,
    by_hook: [...groups.values()].map((g) => ({ ...g, sessions: g.sessions.size }))
      .sort((a, b) => b.blocks - a.blocks || a.hook.localeCompare(b.hook) || a.tool.localeCompare(b.tool)),
    rows,
    truncated: blocks > rows.length,
    archived_rows_skipped: archiveHasRowsInRange(db, 'claude_events', q.from, q.to + 1),
  };
}

// =============================================================================
// ② 프롬프트 종류 판정의 재료
// =============================================================================

export interface PromptSourceRow {
  at: number;
  session_id: string;
  /** 세션 안 턴 번호(turn_id `<세션>-T<번호>`). */
  turn: number | null;
  hub_role: string | null;
  /** 저장된 출처(078). 미분류면 null. */
  stored_origin: string | null;
  /** 프롬프트 원문. 읽지 못하면 null. */
  text: string | null;
}

export const promptsArchived = (db: Database, q: MeasureQuery): boolean => archiveHasRowsInRange(db, 'requests', q.from, q.to + 1);

/** 기간·폴더 조건에 맞는 프롬프트를 오래된 순으로 하나씩 준다. */
export function* scanPrompts(db: Database, q: MeasureQuery): Generator<PromptSourceRow> {
  const starts = q.cwdBy === 'session_start' ? sessionStartCwds(db) : null;
  const roles = hubRoles(db);
  const key = getActiveKey();
  const stmt = db.query(`
    SELECT r.id, r.session_id, r.timestamp, r.turn_id, r.prompt_origin, p.payload, p.payload_algo
    FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id
    WHERE r.type = 'prompt' AND r.timestamp <= ? AND (r.timestamp, r.id) > (?, ?)
    ORDER BY r.timestamp, r.id LIMIT ${CHUNK}`);
  let ts = q.from;
  let id = '';
  for (;;) {
    const rows = stmt.all(q.to, ts, id) as Array<{
      id: string; session_id: string; timestamp: number; turn_id: string | null; prompt_origin: string | null;
      payload: string | null; payload_algo: string | null;
    }>;
    for (const r of rows) {
      const payload = parsePayload(r.payload, r.payload_algo, key);
      if (!inFolders(q, starts?.get(r.session_id) ?? payload?.cwd ?? null)) continue;
      const turn = /-T(\d+)$/.exec(r.turn_id ?? '');
      yield {
        at: r.timestamp,
        session_id: r.session_id,
        turn: turn ? Number(turn[1]) : null,
        hub_role: roles.get(r.session_id) ?? null,
        stored_origin: r.prompt_origin,
        text: typeof payload?.prompt === 'string' ? payload.prompt : null,
      };
    }
    if (rows.length < CHUNK) return;
    ({ timestamp: ts, id } = rows[rows.length - 1]);
  }
}

/** 되풀이 예약은 등록한 뒤 7일까지 돈다(CronCreate). */
const SCHEDULE_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
/** 기간 끝에 걸친 전송을 놓치지 않을 여유. */
const SEND_MARGIN_MS = 60 * 60 * 1000;
const SEND_TEXT = /--text[ =]+(["'])([\s\S]*?)(?<!\\)\1/g;

export interface InsertedTexts {
  /** 다른 터미널에 넣은 글 — Bash `… terminal send … --text "<글>"`. 명령은 앞 TOOL_COMMAND_MAX 자만 저장된다. */
  sent: Array<{ at: number; session_id: string; text: string }>;
  /** 나중에 넣도록 등록한 글 — CronCreate·ScheduleWakeup 의 prompt. */
  scheduled: Array<{ at: number; text: string }>;
}

/** 사람 대신 프롬프트로 들어간 글의 기록. 폴더 조건은 보지 않는다 — 보낸 세션은 받은 세션과 폴더가 다를 수 있다. */
export function listInsertedTexts(db: Database, q: MeasureQuery): InsertedTexts {
  const key = getActiveKey();
  const sent: InsertedTexts['sent'] = [];
  const commands = db.query(`
    SELECT session_id, timestamp, tool_command, tool_command_algo FROM requests
    WHERE type = 'tool_call' AND event_type = 'tool' AND tool_name = 'Bash' AND timestamp >= ? AND timestamp <= ?
      AND (tool_command LIKE '%terminal send%' OR tool_command_algo IS NOT NULL)`,
  ).all(q.from - SEND_MARGIN_MS, q.to + SEND_MARGIN_MS) as Array<{ session_id: string; timestamp: number; tool_command: string; tool_command_algo: string | null }>;
  for (const r of commands) {
    let command: string | null = null;
    try {
      command = decodeText(r.tool_command, r.tool_command_algo, key);
    } catch {
      continue;
    }
    if (!command?.includes('terminal send')) continue;
    for (const m of command.matchAll(SEND_TEXT)) sent.push({ at: r.timestamp, session_id: r.session_id, text: m[2] });
  }

  const scheduled: InsertedTexts['scheduled'] = [];
  const crons = db.query(`
    SELECT r.timestamp, p.payload, p.payload_algo FROM requests r JOIN request_payloads p ON p.request_id = r.id
    WHERE r.type = 'tool_call' AND r.tool_name IN ('CronCreate', 'ScheduleWakeup') AND r.timestamp >= ? AND r.timestamp <= ?`,
  ).all(q.from - SCHEDULE_LOOKBACK_MS, q.to) as Array<{ timestamp: number; payload: string; payload_algo: string | null }>;
  for (const r of crons) {
    const text = parsePayload(r.payload, r.payload_algo, key)?.tool_input?.prompt;
    if (typeof text === 'string' && text.trim() !== '') scheduled.push({ at: r.timestamp, text });
  }
  return { sent, scheduled };
}
