/**
 * 하다 만 일 — 지금 돌지 않는 내 대화에 남은 할 일과, 하루 넘게 답하지 않은 물음(그 전에는 now.ts 의 기다리는 일이다). 응답의 모양은 @spyglass/types now.ts 의 NowLeft.
 *
 * 할 일은 이레 안에 만든 것만 본다. 지금 시각은 부르는 쪽이 주고, 그 뒤의 기록은 보지 않는다.
 * 이름(name)은 getNow 처럼 서버가 붙인다.
 * 호출자: server routes/now.ts (GET /api/now/left) / queries/talks.ts(대화마다 남은 할 일)
 */
import type { Database } from 'bun:sqlite';
import type { NowLeft } from '@spyglass/types';
import { getEventsByTypesInRange } from './event';
import { askOf, isHubWorker, parse, readable } from './now';
import { isPutAway } from './now-away';
import { listSessionStates, type SessionStateRow } from './session-state';

const WINDOW_MS = 7 * 24 * 60 * 60_000;

export type LeftRow = Omit<NowLeft, 'name'>;

/** 새것부터. */
export function listLeft(db: Database, now: number): LeftRow[] {
  const from = now - WINDOW_MS;
  const stopped = listSessionStates(db, { now, activeSince: from }).filter(isStopped);
  return [...todoRows(db, { from, now }, stopped), ...questionRows(db, stopped)].sort((a, b) => b.at - a.at);
}

/** listLeft 의 todo 줄 가운데 이 대화들의 것. */
export function listOpenTodos(db: Database, now: number, sessions: SessionStateRow[]): LeftRow[] {
  return todoRows(db, { from: now - WINDOW_MS, now }, sessions.filter(isStopped));
}

const isStopped = (s: SessionStateRow): boolean => !isHubWorker(s) && (s.state === 'silent' || s.state === 'ended');

/** calls: 이 할 일을 고친 도구 호출, 앞선 것부터. */
interface Todo { id: string; createdAt: number; state: 'open' | 'done' | 'gone'; calls: string[] }
/** to 가 null 이면 제목이나 설명만 고쳤다. */
interface Change { sessionId: string; id: string; at: number; to: 'new' | Todo['state'] | null; call?: string }

function todoRows(db: Database, range: { from: number; now: number }, sessions: SessionStateRow[]): LeftRow[] {
  const changes = Map.groupBy(changesOf(db, range, new Set(sessions.map((s) => s.id))), (c) => c.sessionId);
  return sessions.flatMap((s) => {
    const mine = changes.get(s.id) ?? [];
    const todos = replay(mine);
    const open = todos.filter((t) => t.state === 'open');
    if (open.length === 0) return [];
    // 창을 닫은 것만으로 치운 줄이 다시 나오지 않게, 대화가 아니라 할 일이 마지막으로 바뀐 때를 쓴다.
    const row = { key: `todo:${s.id}`, at: mine.at(-1)!.at };
    if (isPutAway(db, 'todo', row)) return [];
    const subjects = subjectsOf(db, s.id, open).map((subject) => ({ subject, until: subject === null ? null : waitsUntil(subject, range.now) }));
    const ready = subjects.filter((x) => x.until === null);
    return [{
      ...row, kind: 'todo' as const, sessionId: s.id, project: s.project, projectAliasNo: s.projectAliasNo,
      left: open.length, total: todos.filter((t) => t.state !== 'gone').length,
      items: (ready.length > 0 ? ready : subjects).flatMap((x) => x.subject ?? []),
      until: ready.length > 0 ? null : Math.min(...subjects.map((x) => x.until!)),
    }];
  });
}

/** 「기다림: 2027-01-03 · 표 보내기」 「기다림: 12-31 09:37 이후 · 표 보내기」. */
const DATED = /^(?:기다림|waiting(?: for| until)?|待ち|等待)\s*[:：]\s*(?:(\d{4})-)?(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?(?=[\s·,]|$)/i;

/** 제목이 기다린다고 적은 때. 날짜가 없거나 이미 지났으면 null. */
function waitsUntil(subject: string, now: number): number | null {
  const m = DATED.exec(subject.trim());
  if (!m) return null;
  const [month, day, hour, minute] = [m[2], m[3], m[4] ?? 0, m[5] ?? 0].map(Number);
  const thisYear = new Date(now).getFullYear();
  // 해를 적지 않았으면 지금과 가장 가까운 해다.
  const at = (m[1] ? [Number(m[1])] : [thisYear - 1, thisYear, thisYear + 1])
    .map((year) => new Date(year, month - 1, day, hour, minute).getTime())
    .reduce((a, b) => (Math.abs(b - now) < Math.abs(a - now) ? b : a));
  return at > now ? at : null;
}

/** 번호는 목록을 비운 뒤 다시 쓰인다 — 시각 차례로 따라가야 새 할 일이 앞의 것의 상태를 물려받지 않는다. */
function replay(changes: Change[]): Todo[] {
  const todos: Todo[] = [];
  const current = new Map<string, Todo>();
  for (const { id, at, to, call } of changes) {
    const todo = current.get(id);
    if (to === 'new') {
      if (todo?.state === 'open') todo.state = 'gone';
      const added: Todo = { id, createdAt: at, state: 'open', calls: [] };
      current.set(id, added);
      todos.push(added);
    } else if (todo) {
      todo.state = to ?? todo.state;
      if (call) todo.calls.push(call);
    }
  }
  return todos;
}

/** 상태를 바꾼 고침에 수집이 적는 글 — 「#3 → completed」, 「#3 pending→deleted」. 제목만 고치면 「#3 새 제목」이다. */
const STATUS_DETAIL = /^#\S+ [\w?]*→\s?(pending|in_progress|completed|deleted)$/;

/** 대화가 이만큼까지면 세션 색인을 겹쳐 그 대화의 행만 읽는다. 더 많으면 종류 색인만 타는 편이 빠르다. */
const FEW_SESSIONS = 100;

/** 할 일을 만들고 바꾼 기록, 시각 차례. */
function changesOf(db: Database, { from, now }: { from: number; now: number }, sessionIds: Set<string>): Change[] {
  const ofTasks = "event_type IN ('TaskCreated', 'TaskCompleted') AND timestamp >= ?1 AND timestamp <= ?2";
  const few = sessionIds.size <= FEW_SESSIONS;
  const events = (db.query(`
    SELECT session_id AS sessionId, task_id AS id, timestamp AS at, event_type AS type FROM claude_events
     WHERE task_id IS NOT NULL AND ${few ? `rowid IN (
       SELECT rowid FROM claude_events INDEXED BY idx_events_type_time WHERE ${ofTasks}
       INTERSECT SELECT rowid FROM claude_events INDEXED BY idx_events_session_time
        WHERE session_id IN (SELECT value FROM json_each(?3)) AND timestamp >= ?1 AND timestamp <= ?2)` : ofTasks}
  `).all(from, now, ...(few ? [JSON.stringify([...sessionIds])] : [])) as Array<{ sessionId: string; id: string; at: number; type: string }>)
    .filter((e) => sessionIds.has(e.sessionId));
  // 만들기 전에 고친 것은 없다.
  const firstAt = events.reduce((min, e) => Math.min(min, e.at), Infinity);
  if (firstAt === Infinity) return [];
  // 이름으로 고르는 일은 좁은 표가 빠르지만 거기에는 상태가 적힌 tool_detail 이 비어 있다.
  const calls = db.query(`
    SELECT id, session_id AS sessionId, timestamp AS at FROM tool_calls WHERE timestamp >= ? AND timestamp <= ? AND tool_name = 'TaskUpdate'
  `).all(firstAt, now) as Array<{ id: string; sessionId: string; at: number }>;
  const detailOf = db.query('SELECT tool_detail AS detail FROM requests WHERE id = ?');
  return [
    ...events.map(({ sessionId, id, at, type }): Change => ({ sessionId, id, at, to: type === 'TaskCreated' ? 'new' : 'done' })),
    ...calls.filter((c) => sessionIds.has(c.sessionId)).flatMap(({ id, sessionId, at }): Change[] => {
      const { detail } = (detailOf.get(id) ?? { detail: null }) as { detail: string | null };
      const task = /^#(\S+)/.exec(detail ?? '')?.[1];
      const status = STATUS_DETAIL.exec(detail ?? '')?.[1];
      return task ? [{ sessionId, id: task, at, call: id, to: !status ? null : status === 'completed' ? 'done' : status === 'deleted' ? 'gone' : 'open' }] : [];
    }),
  ].sort((a, b) => a.at - b.at);
}

/** 할 일마다의 글, 적힌 것이 없으면 null. 하면서 제목을 고쳐 가므로 마지막으로 고친 것이 먼저다. */
function subjectsOf(db: Database, sessionId: string, open: Todo[]): Array<string | null> {
  const payloadOf = db.query('SELECT payload, payload_algo AS algo FROM request_payloads WHERE request_id = ?');
  const renamed = (call: string): string | undefined => {
    const row = payloadOf.get(call) as { payload: string | null; algo: string | null } | null;
    return (parse(readable(row?.payload ?? null, row?.algo ?? null) ?? '') as { tool_input?: { subject?: string } }).tool_input?.subject;
  };
  const created = getEventsByTypesInRange(db, {
    eventTypes: ['TaskCreated'], sessionId, fromTs: open[0].createdAt, toTs: open.at(-1)!.createdAt, rareInSession: true, limit: 1_000,
  });
  return open.map((t) => {
    for (const call of t.calls.toReversed()) {
      const subject = renamed(call);
      if (subject) return subject;
    }
    const event = created.find((e) => e.task_id === t.id && e.timestamp === t.createdAt);
    const { task_subject: subject } = parse(event?.payload ?? '') as { task_subject?: string };
    return subject || null;
  });
}

function questionRows(db: Database, sessions: SessionStateRow[]): LeftRow[] {
  return sessions.filter((s) => s.state === 'silent' && s.last === 'waiting').flatMap((s) => {
    // 기다리는 줄일 때 치운 것도 치운 것이다.
    const row = s.asks.map((a) => ({ key: `question:${s.id}`, at: a.at })).find((r) => !isPutAway(db, 'question', r) && !isPutAway(db, 'permission', { ...r, key: `permission:${s.id}` }));
    if (!row) return [];
    const ask = askOf(db, s, row.at);
    const items = ask.questions.length > 0 ? ask.questions.map((q) => q.text) : ask.text === null ? [] : [ask.text];
    const count = Math.max(1, items.length);
    return [{ ...row, kind: 'question' as const, sessionId: s.id, project: s.project, projectAliasNo: s.projectAliasNo, left: count, total: count, items, until: null }];
  });
}
