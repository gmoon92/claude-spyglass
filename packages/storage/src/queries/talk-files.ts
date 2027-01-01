/**
 * 대화가 만들고 고친 파일(K24).
 *
 * 편집 도구의 끝난 호출만 센다. 막힌 편집은 끝난 기록이 없어 빠진다.
 * 호출 흐름: server domain/talk-files.ts → 여기
 */
import type { Database } from 'bun:sqlite';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import { isTemp, openText } from './find';

export interface TalkFileRow { path: string; made: boolean; changes: number; at: number; turnId: string | null }

interface EditRow { id: string; at: number; turnId: string | null; tool: string; detail: string | null; found: string | null; algo: string | null }

/** 마지막으로 고친 차례와 함께, 새것부터. temp 는 임시 폴더에 있어 뺀 파일의 수다. */
export function getTalkFiles(db: Database, sessionId: string): { rows: TalkFileRow[]; temp: number } {
  const key = getActiveKey();
  // 노트북의 경로는 tool_detail 에 없어 찾을 글의 표에서 읽는다.
  const edits = db.query(`
    SELECT r.id, r.timestamp AS at, r.turn_id AS turnId, r.tool_name AS tool, r.tool_detail AS detail, f.text AS found, f.text_algo AS algo
      FROM requests r LEFT JOIN find_texts f ON r.tool_detail IS NULL AND f.request_id = r.id AND f.part = 0 AND f.kind = 'file'
     WHERE r.session_id = ? AND r.type = 'tool_call' AND COALESCE(r.event_type, 'tool') = 'tool'
       AND r.tool_name IN ('Write', 'Edit', 'MultiEdit', 'NotebookEdit') ORDER BY r.timestamp, r.id
  `).all(sessionId) as EditRow[];
  const files = new Map<string, TalkFileRow>();
  const temp = new Set<string>();
  for (const e of edits) {
    const path = e.detail ?? openText(e.found, e.algo, key);
    if (!path?.startsWith('/')) continue;
    if (isTemp(path)) { temp.add(path); continue; }
    const file = files.get(path) ?? { path, made: false, changes: 0, at: 0, turnId: null };
    files.set(path, { path, made: file.made || (e.tool === 'Write' && isCreated(db, e.id, key)), changes: file.changes + 1, at: e.at, turnId: e.turnId });
  }
  return { rows: [...files.values()].sort((a, b) => b.at - a.at), temp: temp.size };
}

/** Write 는 있던 파일을 덮을 때도 쓴다. 본문을 못 읽으면 만들었다고 하지 않는다. */
function isCreated(db: Database, requestId: string, key: Buffer | null): boolean {
  const row = db.query('SELECT payload, payload_algo AS algo FROM request_payloads WHERE request_id = ?').get(requestId) as { payload: string; algo: string | null } | null;
  try {
    return (JSON.parse(decodeText(row?.payload ?? null, row?.algo ?? null, key) ?? 'null') as { tool_response?: { type?: unknown } } | null)?.tool_response?.type === 'create';
  } catch {
    return false;
  }
}

/** 이 대화가 그 파일을 고쳤나. 주소로 온 경로를 그대로 믿지 않으려고 본다. */
export const isTalkFile = (db: Database, sessionId: string, path: string): boolean =>
  db.query(`SELECT 1 FROM requests WHERE session_id = ?1 AND type = 'tool_call' AND tool_name IN ('Write', 'Edit', 'MultiEdit') AND tool_detail = ?2
    UNION ALL SELECT 1 FROM find_texts WHERE kind = 'file' AND text = ?2 AND session_id = ?1 LIMIT 1`).get(sessionId, path) !== null;
