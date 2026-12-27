/**
 * session/activity.ts — 세션 한 일 요약 (4.17 F08, ADR-007)
 *
 * 책임:
 *   세션 목록 행 둘째 줄("파일 12개 수정", "명령 40번", "웹 3번")에 쓸 수를 세션 id 묶음으로 한 번에 센다.
 *   LLM 요약은 쓰지 않는다. 세션 목록 API 는 바꾸지 않고(500행 × 집계를 매번 하지 않는다) 보이는 행만 따로 부른다.
 *
 * 정의:
 *   - files_edited : Edit·Write·MultiEdit 의 tool_detail(= file_path 원문, server hook/tool-detail.ts) 중복 제거 수.
 *                    경로 원문은 돌려주지 않는다 — 수만(CON-024, 가리기 대상 원문 노출 방지).
 *   - commands     : Bash 호출 수.
 *   - web          : WebFetch·WebSearch 호출 수.
 *   - duration_ms  : 그 세션의 첫·마지막 기록 시각 차이(모든 행).
 *   - 완료된 호출만 센다(event_type 'tool' 또는 옛 NULL) — 진행 중(pre_tool) 행은 빼서 도구 탭·일별 요약과 같은 기준.
 *   - 서브에이전트가 한 호출도 그 세션의 일이라 함께 센다.
 *   - 보관(archive)으로 옮겨진 행도 합친다(loadArchivedRequestRows — 없으면 비용 없음).
 *   - 기록이 하나도 없는 세션은 맵에서 빠진다.
 *
 * 읽는 양: 세션 50개의 요청 행이 4만 개쯤이라, 행을 하나씩 찾아 읽으면 캐시가 빈 연결에서 2.4초가 걸리고 세션 목록이 그 뒤에서
 *   기다린다. 시각은 색인의 양 끝에서, 도구 수는 좁은 사본(tool_calls)에서 읽고, 파일 경로만 수정 호출의 원본 행에서 찾는다.
 *
 * 호출 흐름: server routes/sessions-activity.ts → getSessionActivity(db, ids)
 */

import type { Database } from 'bun:sqlite';
import { loadArchivedRequestRows } from '../request/read';
import { toolCallSource } from '../request/tool-calls';

export interface SessionActivity {
  files_edited: number;
  commands: number;
  web: number;
  duration_ms: number;
}

const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit']);
const WEB_TOOLS: ReadonlySet<string> = new Set(['WebFetch', 'WebSearch']);

/** 세션마다 첫·마지막 기록 시각 — (session_id, timestamp) 색인의 양 끝만 읽는다. */
const SQL_SPANS = `
  SELECT j.value AS session_id,
         (SELECT MIN(timestamp) FROM requests WHERE session_id = j.value) AS first,
         (SELECT MAX(timestamp) FROM requests WHERE session_id = j.value) AS last
  FROM json_each(?) AS j
`;

interface Acc { files: Set<string>; commands: number; web: number; first: number; last: number }

export function getSessionActivity(db: Database, sessionIds: readonly string[]): Record<string, SessionActivity> {
  const ids = JSON.stringify([...new Set(sessionIds)]);
  const acc = new Map<string, Acc>();
  const see = (id: string, first: number, last: number): Acc => {
    let a = acc.get(id);
    if (!a) { a = { files: new Set(), commands: 0, web: 0, first, last }; acc.set(id, a); }
    a.first = Math.min(a.first, first);
    a.last = Math.max(a.last, last);
    return a;
  };
  const addTool = (a: Acc, tool: string, detail: string | null, calls: number): void => {
    if (EDIT_TOOLS.has(tool)) { if (detail) a.files.add(detail); }
    else if (tool === 'Bash') a.commands += calls;
    else if (WEB_TOOLS.has(tool)) a.web += calls;
  };

  const spans = (db.query(SQL_SPANS).all(ids) as Array<{ session_id: string; first: number | null; last: number | null }>)
    .filter((s): s is { session_id: string; first: number; last: number } => s.first !== null);
  for (const s of spans) see(s.session_id, s.first, s.last);
  if (spans.length > 0) {
    const from = Math.min(...spans.map((s) => s.first));
    const { table, where } = toolCallSource(db, from);
    // 사본은 시각 순서라 기간으로 좁힌다. requests 는 세션 색인으로 찾게 기간을 색인에 쓰지 않는다(+).
    const rows = db.query(`
      SELECT t.session_id, t.tool_name, COUNT(*) AS calls,
             CASE WHEN t.tool_name IN ('Edit', 'Write', 'MultiEdit') THEN (SELECT r.tool_detail FROM requests r WHERE r.id = t.id) END AS detail
      FROM ${table} t
      WHERE ${table === 'tool_calls' ? '' : '+'}t.timestamp >= ? AND ${where}
        AND t.session_id IN (SELECT value FROM json_each(?))
        AND t.tool_name IN ('Edit', 'Write', 'MultiEdit', 'Bash', 'WebFetch', 'WebSearch')
      GROUP BY t.session_id, t.tool_name, detail
    `).all(from, ids) as Array<{ session_id: string; tool_name: string; calls: number; detail: string | null }>;
    for (const r of rows) addTool(acc.get(r.session_id)!, r.tool_name, r.detail, r.calls);
  }

  for (const r of loadArchivedRequestRows(db, { sessionIds: JSON.parse(ids) as string[] })) {
    const a = see(r.session_id, r.timestamp, r.timestamp);
    if (r.type === 'tool_call' && (r.event_type == null || r.event_type === 'tool') && r.tool_name) addTool(a, r.tool_name, r.tool_detail ?? null, 1);
  }

  const out: Record<string, SessionActivity> = {};
  for (const [id, a] of acc) {
    out[id] = { files_edited: a.files.size, commands: a.commands, web: a.web, duration_ms: a.last - a.first };
  }
  return out;
}
