/**
 * queries/hit-rate/earlier-calls.ts — 조회 기간보다 앞에서 부른 문서
 *
 * 기간의 첫날에도 대화는 이어지고 있을 수 있다. 원본에 남은 부름과, 원본이 지워진 뒤에도 남는 판정(turn_hit_summary)을 함께 본다.
 * 판정이 '지침 적용 중' 인 때도 그때 글이 실려 있었다는 뜻이라 부른 때로 친다. 갈라 실행된(forked) 스킬은 글이 실리지 않아 없다.
 *
 * 호출자: server `hit-rate/service.ts`(규칙 판정)·`hit-rate/miss-service.ts`(놓침 후보).
 */
import type { Database } from 'bun:sqlite';
import { ACTIVE_REQUEST_FILTER_SQL } from '../request/read';
import { TEXT_LOADED } from './turn-summary';

export interface EarlierCall {
  session_id: string;
  /** 스킬과 에이전트는 그 종류. `/이름` 은 스킬인지 명령인지 적혀 있지 않아 null. */
  kind: 'skill' | 'agent' | null;
  name: string;
  /** 마지막으로 부른 때. */
  at: number;
}

export function listEarlierCalls(db: Database, before: number, sessionIds: Iterable<string>): EarlierCall[] {
  const requests = db.query(`SELECT CASE tool_name WHEN 'Skill' THEN 'skill' WHEN 'Agent' THEN 'agent' END AS kind,
      CASE WHEN type = 'prompt' THEN LTRIM(slash_command, '/') ELSE tool_detail END AS name, MAX(timestamp) AS at
    FROM requests
    WHERE session_id = ? AND timestamp < ? AND (
      (type = 'prompt' AND slash_command <> '') OR (tool_name IN ('Agent', 'Skill') AND tool_detail IS NOT NULL AND ${ACTIVE_REQUEST_FILTER_SQL}))
    GROUP BY 1, 2`);
  const judged = db.query(`SELECT kind, doc AS name, MAX(turn_at) AS at FROM turn_hit_summary
    WHERE session_id = ? AND turn_at < ? AND doc <> '' AND ${TEXT_LOADED} GROUP BY 1, 2`);
  return [...new Set(sessionIds)].flatMap((session_id) =>
    ([...requests.all(session_id, before), ...judged.all(session_id, before)] as Array<Omit<EarlierCall, 'session_id'>>).map((c) => ({ session_id, ...c })));
}
