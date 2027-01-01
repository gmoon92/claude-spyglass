/**
 * 도는 대화의 이름표 — 패널 「이 컴퓨터」가 프로세스에 붙인다.
 *
 * 무엇이 도는지는 프로세스가 안다. 여기서는 기록만 보고, 프로세스를 못 읽을 때 쓸 상태도 함께 준다.
 * 호출자: server routes/this-computer-talks.ts (GET /api/this-computer/talks), server this-computer/measure.ts(설정 폴더)
 */
import type { Database } from 'bun:sqlite';
import type { ComputerTalkState } from '@spyglass/types';
import { doingOf } from './now';
import { projectAliasNumbers } from './alias-numbers';
import { projectsOf } from './project-alias';
import { listSessionStates } from './session-state';
import { LIVE_STALE_THRESHOLD_MS } from './session';

/** 이보다 오래 조용한 대화는 상태를 셈하지 않는다 — 물음을 찾느라 읽는 기록이 는다. */
const LOOK_BACK_MS = 7 * 24 * 3_600_000;
/** 설정 폴더를 찾느라 볼 대화의 수. */
const RECENT_TALKS = 200;

export interface RunningTalkRow {
  sessionId: string;
  project: string | null;
  projectAliasNo: number | null;
  aliasNo: number | null;
  /** 기록으로 본 상태. 모르면 null. */
  state: ComputerTalkState | null;
  /** 지금의 일을 시킨 때. */
  askedAt: number | null;
  /** waiting 과 idle 이 시작된 때. */
  restedAt: number | null;
  doing: string | null;
}

const STATES = { running: 'working', waiting: 'waiting', resting: 'idle' } as const;

/** @param ids 없으면 기록으로 보아 아직 열린 대화 */
export function getRunningTalks(db: Database, { now, ids }: { now: number; ids?: readonly string[] }): RunningTalkRow[] {
  const states = new Map(listSessionStates(db, { now, activeSince: now - (ids ? LOOK_BACK_MS : LIVE_STALE_THRESHOLD_MS), sessionIds: ids })
    .filter((s) => ids || (s.state !== 'ended' && s.state !== 'silent')).map((s) => [s.id, s]));
  const wanted = ids ?? [...states.keys()];
  const projects = projectsOf(db, [...wanted]);
  const numbers = projectAliasNumbers(db);
  const aliasOf = db.query('SELECT alias_no FROM sessions WHERE id = ?');
  const askedAt = db.query("SELECT MAX(timestamp) AS at FROM requests WHERE session_id = ? AND type = 'prompt' AND timestamp <= ?");
  return wanted.map((id) => {
    const s = states.get(id);
    const project = projects[id] ?? null;
    return {
      sessionId: id, project, projectAliasNo: (project !== null && numbers.get(project)) || null,
      aliasNo: (aliasOf.get(id) as { alias_no: number | null } | null)?.alias_no ?? null,
      // 30분 넘게 조용해도 프로세스가 살아 있으면 마지막에 하던 그대로다.
      state: s ? STATES[s.last] : null,
      askedAt: (askedAt.get(id, now) as { at: number | null } | null)?.at ?? null,
      restedAt: s && s.last !== 'running' ? s.startedAt : null,
      doing: s ? doingOf(db, id, now) : null,
    };
  });
}

/** 기록이 온 Claude Code 의 설정 폴더들. 대화 글의 자리(<설정 폴더>/projects/<폴더>/<대화>.jsonl)에서 안다. */
export function getClaudeHomes(db: Database): string[] {
  const rows = db.query(`
    SELECT (SELECT transcript_path FROM claude_events WHERE session_id = s.id AND transcript_path IS NOT NULL LIMIT 1) AS path
      FROM (SELECT id FROM sessions ORDER BY started_at DESC LIMIT ${RECENT_TALKS}) s
  `).all() as Array<{ path: string | null }>;
  return [...new Set(rows.flatMap(({ path }) => /^(\/.+)\/projects\/[^/]+\/[^/]+\.jsonl$/.exec(path ?? '')?.[1] ?? []))];
}
