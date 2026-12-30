/**
 * hook 모듈 — 들어온 프롬프트가 예약해 둔 글의 실행인지 DB 기록으로 확인한다.
 *
 * 훅 payload 에는 예약 실행 표시가 없다. 등록 기록(CronCreate·ScheduleWakeup)과 같은 글인지 보고(규칙은 prompt-origin.ts
 * matchesScheduledText), 짧은 글이나 등록이 늦게 보이는 글은 프록시 요청의 예약 표시까지 있을 때만 예약으로 본다.
 * 프록시를 거치지 않는 세션에는 그 표시가 없어 짧은 예약 글은 사람으로 남는다.
 *
 * 호출 흐름: handlers/user-prompt-submit(새 행) · prompt-origin-backfill(지난 행) · proxy/handler/persist(표시가 도착한 턴)
 */
import type { Database } from 'bun:sqlite';
import { decodeText, getActiveKey, listScheduledTexts, SCHEDULE_LOOKBACK_MS } from '@spyglass/storage';
import { matchesScheduledText } from './prompt-origin';

/** 예약 실행이 보낸 API 요청의 user-agent 에 Claude Code 가 붙이는 표시. */
const CRON_MARK = 'workload/cron';

export const hasCronMark = (userAgent: string | null): boolean => userAgent?.includes(CRON_MARK) ?? false;

export function turnHasCronMark(db: Database, sessionId: string, turnId: string | null): boolean {
  if (!turnId) return false;
  return db.query(
    `SELECT 1 FROM proxy_requests WHERE session_id = ? AND turn_id = ? AND instr(client_user_agent, '${CRON_MARK}') > 0 LIMIT 1`,
  ).get(sessionId, turnId) !== null;
}

/** 새 프롬프트 — 아직 API 요청이 없어 표시가 필요한 글은 여기서 정하지 않는다(confirmScheduledTurn 이 정한다). */
export function isScheduledPrompt(db: Database, p: { text: string; at: number; session_id: string; project: string | null }): boolean {
  return matchesScheduledText({ ...p, cronMarked: () => false }, listScheduledTexts(db, p.at - SCHEDULE_LOOKBACK_MS, p.at));
}

/** 예약 표시가 붙은 API 요청이 온 턴 — 사람으로 저장된 프롬프트가 등록한 글과 같으면 예약 실행으로 고친다. */
export function confirmScheduledTurn(db: Database, sessionId: string, turnId: string): void {
  const row = db.query(`
    SELECT r.id, r.timestamp, r.preview, r.preview_algo, s.project_name AS project
    FROM requests r LEFT JOIN sessions s ON s.id = r.session_id
    WHERE r.session_id = ? AND r.turn_id = ? AND r.type = 'prompt' AND r.prompt_origin = 'human'
    ORDER BY r.timestamp LIMIT 1`,
  ).get(sessionId, turnId) as { id: string; timestamp: number; preview: string | null; preview_algo: string | null; project: string | null } | null;
  if (row?.preview == null) return;
  const text = decodeText(row.preview, row.preview_algo, getActiveKey());
  if (text === null) return;
  const scheduled = matchesScheduledText(
    { text, at: row.timestamp, session_id: sessionId, project: row.project, cronMarked: () => true },
    listScheduledTexts(db, row.timestamp - SCHEDULE_LOOKBACK_MS, row.timestamp + SCHEDULE_LOOKBACK_MS),
  );
  if (scheduled) db.query(`UPDATE requests SET prompt_origin = 'auto', prompt_instruction = 'scheduled' WHERE id = ?`).run(row.id);
}
