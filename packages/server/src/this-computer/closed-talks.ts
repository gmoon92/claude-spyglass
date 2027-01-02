/**
 * this-computer/closed-talks.ts — 물어 둔 채 꺼진 대화를 끝난 것으로 적는다
 *
 * 창을 닫으면 SessionEnd 가 오지만, 컴퓨터를 다시 켜거나 프로세스가 죽으면 오지 않는다. 그러면 답할 창이 없는 물음이 하루 동안 나를 부른다.
 * 꺼진 것이 확실할 때만 적는다 — Claude Code 가 그 대화를 적어 둔 파일이 있고, 그 프로세스가 없거나 물은 뒤에 시작한 다른 프로그램이다.
 * 파일이 없거나 프로세스를 읽지 못하면 그대로 둔다. 다시 열면 SessionStart 가 되돌린다.
 *
 * 호출 흐름: runtime/lifecycle.ts(알림을 보는 1분마다) → withoutClosedTalks
 */
import type { Database } from 'bun:sqlite';
import { endSession } from '@spyglass/storage';
import type { ThisComputer } from '@spyglass/types';
import type { AlertFacts } from '../alerts/facts';
import { broadcastSessionUpdate } from '../sse';
import { aliveTalks, type Processes, type Reading } from './processes';
import type { RunningTalk } from './running-talks';

type Ask = AlertFacts['asks'][number];

/** 물은 대화 가운데 꺼진 것이 확실한 것. */
export function closedTalks(asks: readonly Ask[], written: readonly RunningTalk[], processes: Processes): Set<string> {
  const alive = new Set(aliveTalks(written, processes).map((t) => t.sessionId));
  return new Set(asks.filter(({ session_id: id, asked_at: at }) => {
    const files = written.filter((t) => t.sessionId === id);
    return files.length > 0 && !alive.has(id) && files.every(({ pid }) => (processes.get(pid)?.startedAt ?? Infinity) > at);
  }).map((a) => a.session_id));
}

/** 잰 답에 없는 대화 가운데 꺼진 것이 확실한 것. 대화를 재지 못했거나 파일이 없으면 모르는 것이라 넣지 않는다. 잰 뒤에 켠 것도 넣지 않는다. */
export function closedSince(ids: readonly string[], written: readonly RunningTalk[] | null, computer: Pick<ThisComputer, 'talks' | 'claude' | 'asOf'> | null): Set<string> {
  if (!written || !computer || computer.claude === null) return new Set();
  const alive = new Set(computer.talks.map((t) => t.sessionId));
  return new Set(ids.filter((id) => {
    const files = written.filter((t) => t.sessionId === id);
    return files.length > 0 && !alive.has(id) && files.every((t) => t.startedAt < computer.asOf);
  }));
}

/** 꺼진 대화의 물음을 뺀 값. 물음이 없으면 프로세스를 읽지 않는다. */
export async function withoutClosedTalks(
  db: Database, facts: AlertFacts, read: { talks: () => Promise<RunningTalk[] | null>; processes: () => Promise<Reading | null> },
): Promise<AlertFacts> {
  if (facts.asks.length === 0) return facts;
  // 차례를 지킨다 — 대화를 나중에 읽으면 그사이 켠 대화가 목록에 없는 프로세스를 가리킨다.
  const written = await read.talks();
  const reading = written && await read.processes();
  if (!written || !reading) return facts;
  const closed = closedTalks(facts.asks, written, reading.processes);
  const lastAt = db.query(`
    SELECT MAX(COALESCE((SELECT MAX(timestamp) FROM claude_events WHERE session_id = ?1), 0),
               COALESCE((SELECT MAX(timestamp) FROM requests WHERE session_id = ?1), 0)) AS at
  `);
  for (const id of closed) {
    const { at } = lastAt.get(id) as { at: number };
    endSession(db, id, at);
    broadcastSessionUpdate({ session_id: id, action: 'ended', ended_at: at });
  }
  return { ...facts, asks: facts.asks.filter((a) => !closed.has(a.session_id)) };
}
