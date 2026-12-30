/**
 * queries/scheduled-texts.ts — 나중에 프롬프트로 들어오도록 등록한 글(CronCreate·ScheduleWakeup 의 prompt)
 *
 * 호출자: server hook/handlers/user-prompt-submit(새 프롬프트마다)·hook/prompt-origin-backfill, ./hub-measure-events
 * 훅 처리 중에도 부르므로 도구 이름 색인을 지정한다 — 플래너는 시각 색인을 골라 기간 안 도구 행을 모두 훑는다.
 * 색인의 부분 조건(059)과 같은 조건을 써야 그 색인을 쓸 수 있다.
 */
import type { Database } from 'bun:sqlite';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';

/** 되풀이 예약은 등록한 뒤 7일까지 돈다(CronCreate). */
export const SCHEDULE_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

export interface ScheduledText {
  at: number;
  session_id: string;
  project: string | null;
  text: string;
}

/** 등록 시각이 [from, to] 인 것. 풀지 못한 행은 뺀다. */
export function listScheduledTexts(db: Database, from: number, to: number): ScheduledText[] {
  const key = getActiveKey();
  const rows = db.query(`
    SELECT r.timestamp AS at, r.session_id, s.project_name AS project, p.payload, p.payload_algo
    FROM requests r INDEXED BY idx_requests_toolstats_covering
    JOIN request_payloads p ON p.request_id = r.id
    LEFT JOIN sessions s ON s.id = r.session_id
    WHERE r.type = 'tool_call' AND r.tool_name IN ('CronCreate', 'ScheduleWakeup')
      AND (r.event_type IS NULL OR r.event_type = 'tool')
      AND r.timestamp >= ? AND r.timestamp <= ?`,
  ).all(from, to) as Array<Omit<ScheduledText, 'text'> & { payload: string; payload_algo: string | null }>;
  const out: ScheduledText[] = [];
  for (const { payload, payload_algo, ...row } of rows) {
    let text: unknown;
    try {
      text = JSON.parse(decodeText(payload, payload_algo, key) ?? '')?.tool_input?.prompt;
    } catch {
      continue;
    }
    if (typeof text === 'string' && text.trim() !== '') out.push({ ...row, text });
  }
  return out;
}
