/**
 * 누가 맡긴 일인가 — 워커의 부탁에서 그 일을 맡긴 대화와 때를 찾는다.
 *
 * 워커는 메일로 일을 받는다. 부탁 바로 뒤에 읽은 메일에 `dispatch from <보낸 터미널>` 이 남고, 터미널은 세션에 적혀 있다(Migration 069).
 * 일을 맡긴 쪽도 워커면 그 일을 맡긴 쪽으로 거슬러 간다. 맡기는 메일이 아닌 것(묻기, 알림)으로는 잇지 않는다 — 다른 일에서 온 말일 수 있다.
 * 확실히 이어지지 않으면 null 이다.
 * 호출자: server routes/usage-today.ts (GET /api/usage/top-asks)
 */
import type { Database } from 'bun:sqlite';
import { readable } from './now';

const DISPATCH = /\bmsg_\w+ dispatch from (term_[\w-]+)/g;
/** 메일은 부탁 뒤 처음 몇 단계 안에 읽는다. */
const STEPS = 3;
/** 팀장과 파트장을 거쳐도 이 안이다. */
const HOPS = 4;

export interface HandedFrom { sessionId: string; /** 맡긴 때에 가장 가까운, 우리가 아는 때. 이보다 뒤의 말은 까닭이 아니다. */ at: number }

/** 일을 맡긴, 워커가 아닌 대화. */
export function handedFrom(db: Database, prompt: { sessionId: string; at: number }): HandedFrom | null {
  const startedBefore = db.query(`
    SELECT s.id, s.hub_role AS role, (SELECT MAX(timestamp) FROM requests WHERE session_id = s.id AND type = 'prompt' AND timestamp <= ?1) AS promptAt
      FROM sessions s WHERE s.orca_terminal = ?2 AND s.started_at <= ?1 ORDER BY s.started_at DESC LIMIT 1
  `);
  let { sessionId, at } = prompt;
  for (let i = 0; i < HOPS; i++) {
    const terminal = senderOf(db, sessionId, at);
    const sender = terminal === null ? null : startedBefore.get(at, terminal) as { id: string; role: string | null; promptAt: number | null } | null;
    if (!sender || sender.promptAt === null) return null;
    if (sender.role !== 'worker') return { sessionId: sender.id, at };
    sessionId = sender.id;
    at = sender.promptAt;
  }
  return null;
}

/** 그 부탁으로 읽은 맡기는 메일의 보낸 이. 둘이 맡겼으면 어느 일인지 모르므로 null. */
function senderOf(db: Database, sessionId: string, at: number): string | null {
  const { next } = db.query("SELECT MIN(timestamp) AS next FROM requests WHERE session_id = ? AND type = 'prompt' AND timestamp > ?").get(sessionId, at) as { next: number | null };
  const rows = db.query(`
    SELECT payload, payload_algo AS algo FROM claude_events
     WHERE session_id = ? AND timestamp >= ? AND timestamp < ? AND event_type IN ('PostToolUse', 'PostToolBatch') ORDER BY timestamp LIMIT ${STEPS}
  `).all(sessionId, at, next ?? Number.MAX_SAFE_INTEGER) as Array<{ payload: string; algo: string | null }>;
  const senders = new Set(rows.flatMap((r) => [...(readable(r.payload, r.algo) ?? '').matchAll(DISPATCH)].map((m) => m[1]!)));
  return senders.size === 1 ? [...senders][0]! : null;
}
