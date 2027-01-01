/**
 * 찾은 줄 하나의 앞뒤 — 그 말의 답, 그다음 부탁, 고른 답과 고르지 않은 보기. 응답의 모양은 @spyglass/types find.ts FoundOne.
 *
 * 줄마다 셈하면 목록이 느려져 고른 줄만 읽는다. 어느 줄인지는 찾기용 표(find_texts)에서, 답과 보기는 원본에서 읽는다.
 * 호출자: server routes/find.ts (GET /api/find/one)
 */
import type { Database } from 'bun:sqlite';
import type { FoundOne } from '@spyglass/types';
import { getActiveKey } from '../runtime/encryption';
import { answerParts } from './answer-text';
import { openText } from './find';
import { decisionsOf, PREVIEW_MAX, type ToolBody } from './find-texts';
import { getTalk } from './talks';

interface Text { at: number; text: string; algo: string | null }
interface Row extends Text { requestId: string; part: number; kind: string; sessionId: string }

/** 없거나 파일이면 null. */
export function getFoundOne(db: Database, id: string, now: number): FoundOne | null {
  const row = rowOf(db, id);
  if (!row || row.kind === 'file') return null;
  const open = (t: Text | null): string | null => t && openText(t.text, t.algo, getActiveKey());
  const mine = (when: string): Text | null => db.query(`SELECT at, text, text_algo AS algo FROM find_texts
    WHERE session_id = ?1 AND kind = 'mine' AND ${when} LIMIT 1`).get(row.sessionId, row.at) as Text | null;
  const ask = row.kind === 'mine' ? row : mine('at <= ?2 ORDER BY at DESC');
  const next = mine('at > ?2 ORDER BY at');
  const answer = row.kind === 'answer' ? open(row) : row.kind === 'mine' ? open(lastAnswer(db, row, next?.at ?? Number.MAX_SAFE_INTEGER)) : null;
  return {
    ask: open(ask),
    answer: answer ? { ...answerParts(answer), text: answer, cut: answer.length >= PREVIEW_MAX } : null,
    state: row.kind === 'mine' && !answer && !next ? getTalk(db, now, row.sessionId)?.state ?? null : null,
    nextAsk: open(next),
    decision: row.kind === 'decision' ? decisionOf(db, row) : null,
  };
}

/** 한 행에서 글이 여럿 나오면 id 뒤에 차례가 붙는다(find.ts rowOf). */
function rowOf(db: Database, id: string): Row | null {
  const get = (requestId: string, part: number): Row | null => db.query(`SELECT request_id AS requestId, part, kind, at, session_id AS sessionId, text, text_algo AS algo
    FROM find_texts WHERE request_id = ? AND part = ?`).get(requestId, part) as Row | null;
  const m = /^(.+)\.(\d+)$/.exec(id);
  return get(id, 0) ?? (m && get(m[1]!, Number(m[2])));
}

/** 다음에 내가 말하기 전까지의 마지막 답. 하위 에이전트의 답은 나에게 한 말이 아니다. */
function lastAnswer(db: Database, { sessionId, at }: Row, before: number): Text | null {
  return db.query(`SELECT timestamp AS at, COALESCE(preview, '') AS text, preview_algo AS algo FROM requests
    WHERE session_id = ? AND type = 'response' AND agent_id IS NULL AND timestamp >= ? AND timestamp < ? ORDER BY timestamp DESC LIMIT 1`)
    .get(sessionId, at, before) as Text | null;
}

/** 본문을 풀 수 없거나 보관 파일로 옮겼으면 null. */
function decisionOf(db: Database, { requestId, part }: Row): FoundOne['decision'] {
  const p = db.query('SELECT payload, payload_algo AS algo FROM request_payloads WHERE request_id = ?').get(requestId) as { payload: string; algo: string | null } | null;
  const text = p && openText(p.payload, p.algo, getActiveKey());
  return (text && decisionsOf(JSON.parse(text) as ToolBody)[part]) || null;
}
