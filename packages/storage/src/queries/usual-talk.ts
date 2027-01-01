/**
 * 평소 대화 하나가 쓰는 양 — 이 대화가 평소의 몇 배인지 견주는 값.
 *
 * 내 대화는 대화 목록(talks.ts)과 같다: 내가 말을 건 것 가운데 워커와 스크립트의 것을 뺀다.
 * 부탁이 둘부터인 대화끼리만 견준다. 한 번 묻고 끝난 대화가 대부분이라 함께 세면 일을 한 대화가 모두 지나치게 크게 나온다.
 * 오늘은 세지 않는다 — 하루 동안 값이 바뀌지 않아, 보는 사이에 몇 배가 흔들리지 않는다.
 * 호출자: server routes/session-summary.ts
 */
import type { Database } from 'bun:sqlite';
import { FIND_TEXTS_COVERED_KEY } from './find-texts';
import { getMetadata } from './metadata';
import { isScripted } from './repeats';
import { localDayStart, median, round, sumBySession } from './request/token-usage';
import { usageRows } from './usage/usage-rows';

const DAYS = 30;
const MIN_TALKS = 10;
const MIN_ASKS = 2;

/** 이 대화와 견줄 지난 30일 내 대화의 가운뎃값. 이 대화의 부탁이 하나뿐이거나 견줄 대화가 열이 안 되면 null. */
export function getUsualTalkWeight(db: Database, sessionId: string, now: number): number | null {
  if (getMetadata(db, FIND_TEXTS_COVERED_KEY) !== '0') return null;
  const { asks } = db.query("SELECT COUNT(*) AS asks FROM find_texts WHERE session_id = ? AND kind = 'mine'").get(sessionId) as { asks: number };
  if (asks < MIN_ASKS) return null;
  const today = localDayStart(now);
  const from = new Date(today);
  from.setDate(from.getDate() - DAYS);
  const mine = new Set((db.query(`SELECT id FROM sessions
    WHERE id IN (SELECT session_id FROM find_texts WHERE kind = 'mine' GROUP BY session_id HAVING COUNT(*) >= ?) AND hub_role IS NOT 'worker'`).all(MIN_ASKS) as Array<{ id: string }>).map((s) => s.id));
  const weights = [...sumBySession(usageRows(db, from.getTime(), today - 1))]
    .filter(([id, s]) => s.weight > 0 && mine.has(id) && !isScripted(db, id)).map(([, s]) => s.weight);
  return weights.length >= MIN_TALKS ? round(median(weights), 1) : null;
}
