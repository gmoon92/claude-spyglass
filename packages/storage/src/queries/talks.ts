/**
 * 대화 목록 — 내가 말을 건 대화와 마지막 답. 응답의 모양은 @spyglass/types talks.ts.
 *
 * 내 대화는 찾을 글만 모은 표(find_texts, Migration 098)의 내 말에서 고른다. 워커와 스크립트가 넣은 말의 대화는 뺀다.
 * 이름(name)과 마지막 부탁(lastAsk)은 getNow 처럼 서버가 붙인다.
 * 호출자: server routes/talks.ts (GET /api/talks)
 */
import type { Database } from 'bun:sqlite';
import type { Talk } from '@spyglass/types';
import { answerParts } from './answer-text';
import { askOf, folderOf, readable, stuckRows, type WaitingRow } from './now';
import { isScripted } from './repeats';
import { LIVE_STALE_THRESHOLD_MS } from './session';
import { listSessionStates, type SessionStateRow } from './session-state';

export type TalkRow = Omit<Talk, 'name' | 'lastAsk' | 'waiting'> & { waiting: WaitingRow | null };

export interface TalksOptions {
  now: number;
  /** 앞 쪽의 next. */
  before?: string;
  limit: number;
}

interface Position { at: number; id: string }
interface Candidate extends Position { ended: number | null }

/** 마지막으로 오간 때. 이벤트는 보지 않는다 — 열어만 둔 창에도 설정이 바뀐 기록이 남아, 오래된 대화가 새것처럼 올라온다. */
const LAST_AT = '(SELECT MAX(timestamp) FROM requests WHERE session_id = s.id AND timestamp <= ?1)';

/** 쪽의 자리를 읽는다. 읽을 수 없으면 null. */
export function parseTalkPosition(raw: string): Position | null {
  const m = /^(\d+)\.(.+)$/.exec(raw);
  return m ? { at: Number(m[1]), id: m[2]! } : null;
}

export function listTalks(db: Database, { now, before, limit }: TalksOptions): { rows: TalkRow[]; next: string | null } {
  const start = before === undefined ? null : parseTalkPosition(before);
  const byNewest = (a: Position, b: Position): number => b.at - a.at || (a.id < b.id ? 1 : -1);
  const candidates = candidatesOf(db, now).filter((c) => !start || c.at < start.at || (c.at === start.at && c.id < start.id)).sort(byNewest);
  // 한 세션씩 따로 읽는 조건이라, 한 쪽이 찰 때까지만 본다.
  const page: Candidate[] = [];
  for (const c of candidates) {
    const over = c.ended !== null || now - c.at > LIVE_STALE_THRESHOLD_MS;
    if (isScripted(db, c.id) || (over && lastAnswer(db, c.id) === null)) continue;
    page.push(c);
    if (page.length > limit) break;
  }
  const more = page.length > limit;
  const rows = rowsOf(db, now, page.slice(0, limit).map((c) => c.id));
  const last = page[limit - 1];
  return { rows, next: more && last ? `${last.at}.${last.id}` : null };
}

/** 대화 하나. 목록에서 빼는 대화도 주소로 열면 준다. 없으면 null. */
export function getTalk(db: Database, now: number, id: string): TalkRow | null {
  return rowsOf(db, now, [id])[0] ?? null;
}

function candidatesOf(db: Database, now: number): Candidate[] {
  return db.query(`
    SELECT * FROM (
      SELECT s.id, s.ended_at AS ended, ${LAST_AT} AS at FROM sessions s
       WHERE s.id IN (SELECT session_id FROM find_texts WHERE kind = 'mine') AND (s.hub_role IS NULL OR s.hub_role <> 'worker')
    ) WHERE at IS NOT NULL
  `).all(now) as Candidate[];
}

/** ids 의 차례를 지킨다. */
function rowsOf(db: Database, now: number, ids: string[]): TalkRow[] {
  const states = new Map(listSessionStates(db, { now, activeSince: 1, sessionIds: ids }).map((s) => [s.id, s]));
  const asking = [...states.values()].filter((s) => s.last === 'waiting' && s.state !== 'ended').map((s) => askOf(db, s));
  const asked = new Set(asking.map((w) => w.sessionId));
  const live = [...states.values()].filter((s) => s.state !== 'ended' && s.state !== 'silent' && !asked.has(s.id));
  const session = db.query(`SELECT ${LAST_AT} AS at, s.alias_no AS aliasNo FROM sessions s WHERE s.id = ?2`);
  const waiting = new Map([...asking, ...(live.length > 0 ? stuckRows(db, now, live) : [])].map((w) => [w.sessionId, w]));
  return ids.flatMap((id) => {
    const s = states.get(id);
    if (!s) return [];
    const ask = waiting.get(id) ?? null;
    const { first, rest } = answerParts(lastAnswer(db, id) ?? '');
    const { at, aliasNo } = session.get(now, id) as { at: number | null; aliasNo: number | null };
    return [{
      sessionId: id, at: at ?? s.startedAt, project: s.project, projectAliasNo: s.projectAliasNo, aliasNo, folder: ask ? ask.folder : folderOf(db, id, now),
      state: ask?.kind ?? (s.state === 'running' ? 'running' : isAnswered(db, s) ? 'answered' : null),
      waiting: ask, answer: first, rest,
    }];
  });
}

/** 답을 마친 뒤로 새 일이 없는가. 창을 닫은 기록이 뒤에 남으면 마지막 기록만으로는 알 수 없다. */
function isAnswered(db: Database, s: SessionStateRow): boolean {
  if (s.last === 'resting') return true;
  return db.query(`
    SELECT 1 FROM claude_events WHERE session_id = ?1 AND event_type IN ('Stop', 'StopFailure')
       AND timestamp >= COALESCE((SELECT MAX(timestamp) FROM requests WHERE session_id = ?1 AND type IN ('prompt', 'tool_call')), 0) LIMIT 1
  `).get(s.id) !== null;
}

/** 마지막 답. 하위 에이전트의 답은 나에게 한 말이 아니다. */
function lastAnswer(db: Database, sessionId: string): string | null {
  const row = db.query(`
    SELECT preview, preview_algo FROM requests
     WHERE session_id = ? AND type = 'response' AND agent_id IS NULL ORDER BY timestamp DESC LIMIT 1
  `).get(sessionId) as { preview: string | null; preview_algo: string | null } | null;
  return row && (readable(row.preview, row.preview_algo) ?? '');
}
