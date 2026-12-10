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
 * 호출 흐름: server routes/sessions-activity.ts → getSessionActivity(db, ids)
 */

import type { Database } from 'bun:sqlite';
import { loadArchivedRequestRows } from '../request/read';

export interface SessionActivity {
  files_edited: number;
  commands: number;
  web: number;
  duration_ms: number;
}

const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit']);
const WEB_TOOLS: ReadonlySet<string> = new Set(['WebFetch', 'WebSearch']);

const SQL_ROWS = `
  SELECT session_id, timestamp, type, event_type, tool_name, tool_detail
  FROM requests
  WHERE session_id IN (SELECT value FROM json_each(?))
`;

interface ActivityRow {
  session_id: string;
  timestamp: number;
  type: string | null;
  event_type: string | null;
  tool_name: string | null;
  tool_detail: string | null;
}

interface Acc { files: Set<string>; commands: number; web: number; first: number; last: number }

export function getSessionActivity(db: Database, sessionIds: readonly string[]): Record<string, SessionActivity> {
  const ids = [...new Set(sessionIds)];
  if (ids.length === 0) return {};
  const acc = new Map<string, Acc>();
  const add = (r: ActivityRow): void => {
    let a = acc.get(r.session_id);
    if (!a) { a = { files: new Set(), commands: 0, web: 0, first: r.timestamp, last: r.timestamp }; acc.set(r.session_id, a); }
    if (r.timestamp < a.first) a.first = r.timestamp;
    if (r.timestamp > a.last) a.last = r.timestamp;
    const completedTool = r.type === 'tool_call' && (r.event_type == null || r.event_type === 'tool') && r.tool_name;
    if (!completedTool) return;
    if (EDIT_TOOLS.has(r.tool_name!)) { if (r.tool_detail) a.files.add(r.tool_detail); }
    else if (r.tool_name === 'Bash') a.commands++;
    else if (WEB_TOOLS.has(r.tool_name!)) a.web++;
  };

  for (const r of db.query(SQL_ROWS).all(JSON.stringify(ids)) as ActivityRow[]) add(r);
  for (const id of ids) {
    for (const r of loadArchivedRequestRows(db, { sessionId: id })) add(r as unknown as ActivityRow);
  }

  const out: Record<string, SessionActivity> = {};
  for (const [id, a] of acc) {
    out[id] = { files_edited: a.files.size, commands: a.commands, web: a.web, duration_ms: a.last - a.first };
  }
  return out;
}
