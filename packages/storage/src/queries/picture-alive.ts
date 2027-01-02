/**
 * 그림을 움직이는 값 — 지금 도는 대화의 속도, 끝난 부탁, 이어 막힌 묶음. 응답의 모양은 @spyglass/types picture.ts 의 DayAlive.
 *
 * 1분에 한 번 넘게 불린다. 그래서 막힘은 지난번에 읽은 곳 뒤의 기록만 읽어 잇는다.
 * 날씨로 바꾸는 금은 @spyglass/types weather.ts 에 있다.
 * 호출자: queries/picture-day.ts
 */
import type { Database } from 'bun:sqlite';
import { FOG_FROM, STUCK_GROUP_MS, type DayAlive, type StuckRun } from '@spyglass/types';
import { usageWeight } from '../domain/usage-weight';
import { getEventsByTypesInRange, parsePayload } from './event';
import { hasIndex, indexedBy } from './first-screen-indexes';
import { FRICTION_MAX_LIMIT, successEndsIn } from './friction';
import { turnAt } from './now';
import { inScope, type ProjectScope } from './project-scope';
import { round } from './request/token-usage';
import { myTalksBetween } from './session-state';
import { countEditedFiles } from './talk-asks';
import { callRows } from './usage/usage-rows';
import { STEP_MS, usualStep } from './usual-step';

/** 평소의 몇 배부터 1 인가. */
const FULL = 3;

interface Range { from: number; now: number; project: ProjectScope | null }

export function getDayAlive(db: Database, { from, now, project, running }: Range & { running: string[] }): DayAlive {
  return {
    live: liveOf(db, running, now),
    done: doneIn(db, from, now).filter((d) => inScope(project, d.talkId)),
    stuck: stuckIn(db, from, now).filter((s) => inScope(project, s.talkId)),
  };
}

// ── 속도 ────────────────────────────────────────────────────────────

function liveOf(db: Database, running: string[], now: number): DayAlive['live'] {
  if (running.length === 0) return [];
  const usual = usualStep(db, now);
  const used = new Map<string | null, number>();
  for (const c of usual === null ? [] : callRows(db, now - STEP_MS, now)) used.set(c.sessionId, (used.get(c.sessionId) ?? 0) + usageWeight(c));
  return running.map((talkId) => {
    const times = usual === null ? null : round((used.get(talkId) ?? 0) / usual, 2);
    return { talkId, rate: times === null ? 1 / FULL : Math.min(1, round(times / FULL, 3)), times };
  });
}

/** 첫 화면의 색인이 없을 때, 그 대화의 그 종류를 색인 둘의 겹침으로 찾는다. 하나만 쓰면 모든 대화의 하루치 행이나 그 대화의 모든 행을 읽는다. */
const eventIds = (type: string, talk: string, from: string, to: string): string => `
  SELECT id FROM claude_events INDEXED BY idx_events_type_time WHERE event_type = ${type} AND timestamp >= ${from} AND timestamp <= ${to}
  INTERSECT SELECT id FROM claude_events INDEXED BY idx_events_session_time WHERE session_id ${talk} AND timestamp >= ${from} AND timestamp <= ${to}`;

// ── 끝난 부탁 ────────────────────────────────────────────────────────

/** 답이 끝난 뒤에도 맡긴 에이전트가 파일을 고칠 수 있는 시간. 이만큼 지난 부탁은 다시 세지 않는다. */
const SETTLE_MS = 60 * 60_000;
const filesOf = new WeakMap<Database, Map<string, number>>();

/** 내가 보낸 부탁 뒤에, 다른 말이 오기 전에 답이 끝난 때. 부탁 하나에 한 번이다. */
function doneIn(db: Database, from: number, now: number): DayAlive['done'] {
  const prompts = indexedBy(db, 'idx_requests_prompts', 'idx_requests_session_type_ts_asc');
  const ready = hasIndex(db, 'idx_events_main_stop');
  const stops = ready
    ? "INDEXED BY idx_events_main_stop WHERE e.event_type = 'Stop' AND e.timestamp >= ?1 AND e.timestamp <= ?2"
    : `NOT INDEXED WHERE e.id IN (${eventIds("'Stop'", 'IN (SELECT value FROM json_each(?3))', '?1', '?2')})`;
  const rows = db.query(`
    SELECT talkId, at, p.turn_id AS turnId, COALESCE(p.turn_id, p.id) AS ask FROM (
      SELECT e.session_id AS talkId, e.timestamp AS at,
             (SELECT MAX(timestamp) FROM requests ${prompts} WHERE session_id = e.session_id AND type = 'prompt' AND timestamp <= e.timestamp) AS askedAt
        FROM claude_events e ${stops} AND e.agent_id IS NULL
    ) JOIN requests p ${prompts} ON p.session_id = talkId AND p.type = 'prompt' AND p.timestamp = askedAt AND p.prompt_origin = 'human'
     WHERE p.id = (SELECT MAX(id) FROM requests ${prompts} WHERE session_id = talkId AND type = 'prompt' AND timestamp = askedAt) -- 같은 때의 부탁이 둘이어도 하나
       AND NOT EXISTS (SELECT 1 FROM sessions WHERE id = talkId AND hub_role = 'worker')
     ORDER BY at
  `).all(from, now, ...(ready ? [] : [JSON.stringify(myTalksBetween(db, from, now))])) as Array<{ talkId: string; at: number; turnId: string | null; ask: string }>;
  const known = filesOf.get(db);
  const settled = new Map<string, number>();
  const first = new Map<string, DayAlive['done'][number]>();
  for (const { talkId, at, turnId, ask } of rows) {
    if (first.has(ask)) continue;
    const files = known?.get(ask) ?? (turnId === null ? 0 : countEditedFiles(db, talkId, turnId));
    if (at < now - SETTLE_MS) settled.set(ask, files);
    first.set(ask, { talkId, at, turnId, files });
  }
  filesOf.set(db, settled);
  return [...first.values()];
}

// ── 막힘 ────────────────────────────────────────────────────────────

interface Fail { at: number; /** 출력 없이 「Exit code 1」 뿐. 찾는 것이 없다는 답일 때가 많다. */ silent: boolean }
interface Group { fails: Fail[]; solved_at: number | null }
interface Actor {
  talkId: string;
  agentId: string | null;
  tool: string;
  /** 뒤에 새 묶음이 생겨 더 바뀌지 않는 것. */
  fixed: Group[];
  /** 아직 묶음이 바뀔 수 있는 막힘. */
  fails: Fail[];
  /** 그 막힘을 지금까지의 기록으로 묶은 것. */
  groups: Group[];
  /** 묶음을 셈한 때. 막힘이 더 오면 0 으로 돌린다. */
  sortedAt: number;
}
interface Seen { from: number; readTo: number; lastId: number; actors: Map<string, Actor> }

const seenOf = new WeakMap<Database, Seen>();
/** 조금 늦게 적힌 기록까지 다시 훑는 시간. */
const LATE_MS = 60_000;

function stuckIn(db: Database, from: number, now: number): StuckRun[] {
  let seen = seenOf.get(db);
  // 시각이 뒤로 갔거나 앞의 것이 모자라면 처음부터 읽는다.
  if (!seen || from < seen.from || now < seen.readTo) seenOf.set(db, seen = { from, readTo: from, lastId: 0, actors: new Map() });
  const events = getEventsByTypesInRange(db, { eventTypes: ['PostToolUseFailure'], fromTs: Math.max(from, seen.readTo - LATE_MS), toTs: now, limit: FRICTION_MAX_LIMIT })
    .filter((e) => (e.id ?? 0) > seen.lastId).reverse();
  for (const e of events) {
    seen.lastId = Math.max(seen.lastId, e.id ?? 0);
    const p = parsePayload(e.payload) as { tool_name?: string; error?: unknown; is_interrupt?: boolean };
    if (p.is_interrupt === true || !p.tool_name) continue;
    const key = JSON.stringify([e.session_id, e.agent_id ?? null, p.tool_name]);
    const actor = seen.actors.get(key) ?? { talkId: e.session_id, agentId: e.agent_id ?? null, tool: p.tool_name, fixed: [], fails: [], groups: [], sortedAt: 0 };
    actor.fails.push({ at: e.timestamp, silent: typeof p.error === 'string' && p.error.trim() === 'Exit code 1' });
    actor.fails.sort((a, b) => a.at - b.at);
    actor.sortedAt = 0;
    seen.actors.set(key, actor);
  }
  Object.assign(seen, { from, readTo: now });
  for (const [key, actor] of seen.actors) {
    const last = actor.fails.at(-1)!.at;
    if (last < from) { seen.actors.delete(key); continue; }
    // 마지막 막힘에서 한 묶음의 시간이 지난 뒤에 셈한 것은 더 바뀌지 않는다.
    if (actor.sortedAt > last + STUCK_GROUP_MS) continue;
    const groups = groupsOf(db, actor);
    if (groups.length > 0) {
      actor.fixed.push(...groups.slice(0, -1).filter(isStuck));
      actor.groups = groups.slice(-1);
      actor.fails = groups.at(-1)!.fails;
    }
    actor.sortedAt = now;
  }
  return [...seen.actors.values()].flatMap(({ talkId, tool, fixed, groups }) => [...fixed, ...groups.filter(isStuck)]
    .map((g): StuckRun => ({ talkId, tool, fails: g.fails.map((f) => f.at), solved_at: g.solved_at })))
    .filter((r) => r.fails.at(-1)! >= from).sort((a, b) => a.fails[0]! - b.fails[0]!)
    .map((r) => ({ ...r, turnId: turnAt(db, r.talkId, r.fails[0]!) }));
}

const isStuck = ({ fails }: Group): boolean => fails.length >= FOG_FROM && !fails.every((f) => f.silent);

/** 한 에이전트의 한 도구가 막힌 것을 묶음으로 나눈다. 이어 막힌 것이 될 만큼 몰려 있지 않으면 기록을 더 읽지 않고 빈 목록을 준다. */
function groupsOf(db: Database, { talkId, agentId, tool, fails }: Actor): Group[] {
  if (!fails.some((f, i) => i >= FOG_FROM - 1 && f.at - fails[i - FOG_FROM + 1]!.at <= STUCK_GROUP_MS)) return [];
  const span = { first_at: fails[0]!.at, last_at: fails.at(-1)!.at + STUCK_GROUP_MS };
  const good = successEndsIn(db, { session_id: talkId, agent_id: agentId, tool_name: tool, ...span }).sort((a, b) => a - b);
  const ofTalk = hasIndex(db, 'idx_events_tool_batch')
    ? "INDEXED BY idx_events_tool_batch WHERE event_type = 'PostToolBatch' AND session_id = ?1 AND timestamp >= ?3 AND timestamp <= ?4"
    : `NOT INDEXED WHERE id IN (${eventIds("'PostToolBatch'", '= ?1', '?3', '?4')})`;
  const batches = (db.query(`SELECT timestamp AS at FROM claude_events ${ofTalk} AND agent_id IS ?2 ORDER BY timestamp`)
    .all(talkId, agentId, span.first_at, span.last_at) as Array<{ at: number }>).map((b) => b.at);

  const groups: Group[] = [];
  for (const fail of fails) {
    const group = groups.at(-1);
    const start = group?.fails[0]!.at ?? 0;
    const before = group?.fails.at(-1)!.at ?? 0;
    if (group && group.solved_at === null) group.solved_at = good.find((g) => g > before && g < fail.at && g - start <= STUCK_GROUP_MS) ?? null;
    const broken = !group || fail.at - start > STUCK_GROUP_MS || good.some((g) => g > before && g < fail.at);
    if (broken) groups.push({ fails: [fail], solved_at: null });
    else if (!batches.length || batches.find((b) => b >= before) !== batches.find((b) => b >= fail.at) || batches.at(-1)! < fail.at) group.fails.push(fail);
  }
  const last = groups.at(-1)!;
  last.solved_at = good.find((g) => g > last.fails.at(-1)!.at && g - last.fails[0]!.at <= STUCK_GROUP_MS) ?? null;
  return groups;
}
