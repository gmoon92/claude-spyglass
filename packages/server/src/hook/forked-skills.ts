/**
 * 갈라 실행된(forked) 스킬을 적는다.
 *
 * 이런 스킬은 도구 훅이 오지 않아 requests 에 없고, 묶음 이벤트(PostToolBatch)의 결과 글에만 남는다.
 * 호출 흐름: events.ts(받을 때) → recordForkedSkills / runtime/usage-sync.ts(지난 것을 한 번) → backfillForkedSkills
 */
import type { Database } from 'bun:sqlite';
import {
  addForkedCall, decodeText, getActiveKey, getMetadata, getToolUseTurn, judgeAllAgain, listBatchesAfter, listForkedCalls, metaUsageTarget, recountDocCalls, setMetadata,
  type BatchRow,
} from '@spyglass/storage';
import { getTurnIdAt } from './turn';

const TELLING = '(forked execution)';
/** 이 꼴이 아니면 적지 않는다. 실패한 것과 모르는 꼴은 불렀는지 알 수 없다. */
const COMPLETED = /^Skill "[^"\n]+" completed \(forked execution\)\.\n\nResult:/;

interface BatchCall { tool_name?: unknown; tool_input?: unknown; tool_use_id?: unknown; tool_response?: unknown }

/** 묶음 하나에서 갈라 실행된 스킬을 적는다. 여러 번 불러도 같다. @returns 새로 적은 수 */
export function recordForkedSkills(db: Database, event: { session_id: string; timestamp: number }, payload: unknown): number {
  const list = (payload as { tool_calls?: unknown } | null)?.tool_calls;
  const calls = Array.isArray(list) ? (list as Array<BatchCall | null>) : [];
  let added = 0;
  for (const call of calls) {
    if (call?.tool_name !== 'Skill' || typeof call.tool_use_id !== 'string' || typeof call.tool_response !== 'string' || !COMPLETED.test(call.tool_response)) continue;
    const name = metaUsageTarget('Skill', call.tool_input)?.name;
    if (!name) continue;
    const turn_id = turnOfBatch(db, event.session_id, calls) ?? getTurnIdAt(db, event.session_id, event.timestamp);
    if (addForkedCall(db, { tool_use_id: call.tool_use_id, session_id: event.session_id, turn_id, called_at: event.timestamp, name })) added++;
  }
  return added;
}

/** 함께 부른 도구의 차례. 갈라 도는 사이에 새 글이 오면 끝난 때의 차례는 부른 차례가 아니다. */
function turnOfBatch(db: Database, sessionId: string, calls: ReadonlyArray<BatchCall | null>): string | null {
  for (const call of calls) {
    const turnId = typeof call?.tool_use_id === 'string' ? getToolUseTurn(db, sessionId, call.tool_use_id) : null;
    if (turnId) return turnId;
  }
  return null;
}

/** 어디까지 봤나: `<때>|<번호>`, 다 봤으면 done. */
const BACKFILL_KEY = 'forked_skill_calls.backfill';
const DONE = 'done';

/** 지난 묶음을 rows 개씩 보고 적는다. 다 봤으면 true. 본문은 쓰기 잠금 밖에서 푼다. */
export function backfillForkedSkills(db: Database, rows = 200): boolean {
  const at = getMetadata(db, BACKFILL_KEY);
  if (at === DONE) return true;
  const [ts, id] = at ? at.split('|').map(Number) as [number, number] : [0, 0];
  const batches = listBatchesAfter(db, { ts, id }, rows);
  const found = batches.flatMap((b) => {
    const payload = forkedPayload(b);
    return payload === null ? [] : [{ ...b, payload }];
  });
  const isLast = batches.length < rows;
  db.transaction(() => {
    for (const b of found) recordForkedSkills(db, b, b.payload);
    if (isLast && listForkedCalls(db).length > 0) {
      recountDocCalls(db);
      judgeAllAgain(db); // 갈라 부른 차례가 놓침으로 적혀 있을 수 있다
    }
    const last = batches.at(-1);
    setMetadata(db, BACKFILL_KEY, isLast ? DONE : `${last!.timestamp}|${last!.id}`);
  }).immediate();
  return isLast;
}

/** 갈라 실행된 것이 있는 묶음만 푼다. 깨졌거나 열쇠가 없는 기록은 건너뛴다. */
function forkedPayload(b: BatchRow): unknown {
  try {
    const text = decodeText(b.payload, b.payload_algo, getActiveKey());
    return text?.includes(TELLING) ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}
