/**
 * 대화마다 쓴 Claude Code 의 버전(talk_versions, Migration 108). 요청에 버전이 없는 대화, 곧 사용량 수집을 켜지 않은 대화에 쓴다.
 *
 * 호출자: server hook/persist.ts(적기), queries/usage/context-basis.ts(읽기)
 */
import type { Database } from 'bun:sqlite';

/** at 에 이 버전으로 답했다. 아는 것과 같으면 적지 않는다. */
export function noteTalkVersion(db: Database, sessionId: string, version: string, at: number): void {
  const known = db.query('SELECT version FROM talk_versions WHERE session_id = ? AND from_ts <= ? ORDER BY from_ts DESC LIMIT 1').get(sessionId, at) as { version: string } | null;
  if (known?.version === version) return;
  db.query(`INSERT OR REPLACE INTO talk_versions (session_id, from_ts, version)
    VALUES (?1, COALESCE((SELECT MAX(timestamp) FROM requests WHERE session_id = ?1 AND type = 'prompt' AND timestamp <= ?2), ?2), ?3)`).run(sessionId, at, version);
}

/** 그때의 버전을 주는 함수. 처음 적은 때보다 앞이면 모르므로 null. */
export function talkVersionReader(db: Database, sessionId: string): (at: number) => string | null {
  const rows = db.query('SELECT from_ts, version FROM talk_versions WHERE session_id = ? ORDER BY from_ts').all(sessionId) as Array<{ from_ts: number; version: string }>;
  return (at) => rows.findLast((r) => r.from_ts <= at)?.version ?? null;
}
