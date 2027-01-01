/**
 * 대화가 읽은 규칙과 스킬. 응답의 모양은 @spyglass/types talk-asks.ts TalkReads.
 *
 * 규칙은 열 때나 파일을 열 때 저절로 실린 것(InstructionsLoaded)이고, 스킬은 불린 것이다. 하위 에이전트의 것은 뺀다.
 * 호출자: server routes/talk-asks.ts
 */
import type { Database } from 'bun:sqlite';
import type { TalkReads } from '@spyglass/types';
import { getEventsByTypesInRange } from './event';
import { parse } from './now';

/** 압축할 때마다 다시 실려 같은 파일이 여러 번 온다. */
const LOADS_MAX = 5_000;

export function getTalkReads(db: Database, talkId: string): TalkReads {
  const loads = getEventsByTypesInRange(db, { eventTypes: ['InstructionsLoaded'], sessionId: talkId, rareInSession: true, limit: LOADS_MAX });
  const paths = loads.filter((e) => !e.agent_id).map((e) => (parse(e.payload) as { file_path?: unknown }).file_path);
  const skills = db.query(`SELECT tool_detail AS name, COUNT(*) AS calls FROM requests
    WHERE session_id = ? AND type = 'tool_call' AND tool_name = 'Skill' AND tool_detail IS NOT NULL AND agent_id IS NULL AND (event_type IS NULL OR event_type = 'tool')
    GROUP BY tool_detail ORDER BY calls DESC, name`).all(talkId) as TalkReads['skills'];
  return { rules: [...new Set(paths.filter((path) => typeof path === 'string'))].sort(), skills };
}
