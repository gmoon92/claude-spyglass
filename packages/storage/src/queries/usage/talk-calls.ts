/**
 * 대화 하나의 본체 호출 — 대화가 얼마나 찼는지를 재는 호출. 하위 에이전트, 제목 짓기 같은 부가 요청, 압축 요약 요청은 아니다.
 *
 * 프록시를 거친 호출은 그 요청의 모양(proxy.ts mainThreadRequest)까지 보아야 가려진다. 행마다 디스크를 읽으므로 부르는 쪽이
 * 필요한 호출만 main 으로 묻는다.
 * 호출자: queries/compaction.ts
 */
import type { Database } from 'bun:sqlite';
import { mainThreadRequest, type MainRequest } from '../proxy';
import { resolveCalls } from './api-calls';
import type { QueueRow } from './recount-queue';

export interface TalkCall { call_key: string; ts: number; model: string; agent_id: string; i: number; o: number; cc: number; cr: number }

/** 이 호출 때 대화에 든 토큰. */
export const contextOf = (c: TalkCall): number => c.i + c.cr + c.cc;

/** 대화의 호출 모두, 앞선 것부터. 방금 저장해 아직 비우지 않은 것도 든다. 업데이트한 뒤 표를 채우는 몇 분 동안은 채운 데까지다. */
export function talkCalls(db: Database, sessionId: string): TalkCall[] {
  return db.transaction((): TalkCall[] => {
    const calls = new Map((db.query(`SELECT call_key, ts, model, agent_id, tokens_input AS i, tokens_output AS o, cache_creation_tokens AS cc, cache_read_tokens AS cr
      FROM api_calls WHERE session_id = ?`).all(sessionId) as TalkCall[]).map((c) => [c.call_key, c]));
    const marked = db.query("SELECT session_id, item FROM recount_queue WHERE kind = 'usage' AND session_id = ?").all(sessionId) as QueueRow[];
    for (const { before, after } of resolveCalls(db, marked)) {
      if (before?.session_id === sessionId) calls.delete(before.call_key);
      if (after?.session_id === sessionId) calls.set(after.call_key, after);
    }
    return [...calls.values()].sort((a, b) => a.ts - b.ts);
  })();
}

/** 본체 호출인지 묻는 함수. 본체면 나눌 값을 정하는 것(beta 헤더와 Claude Code 의 버전)을, 아니면 null 을 준다. */
export function mainCallReader(db: Database): (c: Pick<TalkCall, 'agent_id' | 'call_key'>) => MainRequest | null {
  const request = mainThreadRequest(db);
  return (c) => {
    if (c.agent_id !== '') return null;
    return c.call_key.startsWith('p|') ? request(c.call_key.slice(2)) : { beta: null, version: null };
  };
}
