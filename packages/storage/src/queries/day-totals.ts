/**
 * 하루의 합계(day_totals, Migration 100) — 원본과 시간 합계가 지워진 뒤에도 남는 하루 한 줄.
 *
 * 끝난 날만 센다. 늦게 오는 기록과 나중에 정해지는 것(부탁의 출처, 워커인지)이 있어 RECHECK_DAYS 동안 날마다 다시 세고, 그 뒤로는 굳는다.
 * 원본을 지우기 전에는 settleUsage 가 밀린 날을 마저 센다 — 하루라도 원본이 지워진 날의 줄은 다시 세지 않는다.
 * 호출 흐름: server runtime/usage-sync.ts → backfillDayTotals / usage/settle.ts → backfillDayTotals /
 *   server docs-health/turn-snapshot.ts → recountMissedDocs / server hook/forked-skills.ts → recountDocCalls
 */
import type { Database } from 'bun:sqlite';
import { usageWeight } from '../domain/usage-weight';
import { isTemp, localDay } from './find';
import { listForkedCalls } from './forked-skills';
import { FRICTION_MAX_LIMIT, getFrictionSummary, STUCK_STREAK } from './friction';
import { getMetadata, setMetadata } from './metadata';
import { round } from './request/token-usage';
import { getToolFailures } from './request/tool-failure';
import { rawKeptFrom, usageRows } from './usage/usage-rows';

/** `<어느 날까지 한 바퀴 셌나>|<도는 중이면 다음에 셀 날>` */
const AT_KEY = 'day_totals_at';
const RECHECK_DAYS = 7;

/** 모르는 값은 null 이다. */
interface Known { asks: number | null; made: Set<string> | null; edited: Set<string> | null; tasks: number | null; failures: number | null; stuck: number | null; docCalls: number | null; docs: Set<string> | null; missed: number | null }
interface Sum extends Known {
  models: Map<string, number>;
  weight: number; mine: number; worker: number;
  talks: number; talksMine: number; talksWorker: number;
}

const startOf = (day: string): number => new Date(`${day}T00:00:00`).getTime();
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDay(d.getTime());
}

/** 아직 세지 않은 날을 하루 센다. 기록이 없는 날은 건너뛴다. 어제까지 다 셌으면 true. */
export function backfillDayTotals(db: Database, now = Date.now()): boolean {
  const today = localDay(now);
  const [through = '', next = ''] = (getMetadata(db, AT_KEY) ?? '').split('|');
  if (through === today) return true;
  const day = next || firstDay(db, through, today);
  const sums = day < today ? db.transaction(() => countDay(db, day))() : null;
  const after = day < today ? nextDay(db, addDays(day, 1), today) : today;
  db.transaction(() => {
    if (sums) write(db, day, sums);
    setMetadata(db, AT_KEY, after < today ? `${through}|${after}` : `${today}|`);
  }).immediate();
  return after >= today;
}

/** 기록이 있는 날의 수. 끝난 날만 세어 둔 표라 오늘은 들지 않는다. */
export function countRecordDays(db: Database): number {
  return (db.query("SELECT COUNT(*) AS n FROM day_totals WHERE project_name = ''").get() as { n: number }).n;
}

/** 세는 기록이 사는 곳과 그 시각(ms). 모두 그 시각으로 시작하는 색인이 있다. */
const DATED = [
  ['usage_by_session_hour', 'hour', 1], ['tool_runs_by_hour', 'hour', 1], ['stats_meta_usage_hourly', 'hour_ts', 1000], ['turn_hit_summary', 'hour_ts', 1000],
  ['forked_skill_calls', 'called_at', 1], ['proxy_requests', 'timestamp', 1], ['requests', 'timestamp', 1], ['claude_events', 'timestamp', 1],
] as const;

/**
 * day 이거나 그 뒤로 기록이 있는 첫날, 없으면 오늘. 빈 날에는 쓸 줄이 없다 — 시계가 틀린 기록이 하나 섞이면 빈 날이 수만 일이다.
 * 이미 센 날은 기록이 없어졌어도 다시 본다.
 */
function nextDay(db: Database, day: string, today: string): string {
  const from = startOf(day);
  const firsts = DATED.flatMap(([table, column, ms]) => {
    const { at } = db.query(`SELECT MIN(${column}) AS at FROM ${table} WHERE ${column} >= ?`).get(Math.floor(from / ms)) as { at: number | null };
    return at === null ? [] : [localDay(at * ms)];
  });
  const counted = db.query('SELECT MIN(day) AS day FROM day_totals WHERE day >= ?').get(day) as { day: string | null };
  return [...firsts, counted.day ?? today, today].reduce((a, b) => (b < a ? b : a));
}

/** 한 바퀴를 어느 날부터 도나. 처음이면 합계가 남은 첫날이다. */
function firstDay(db: Database, through: string, today: string): string {
  if (through) return addDays(through < today ? through : today, -RECHECK_DAYS);
  const { hour } = db.query('SELECT MIN(hour) AS hour FROM usage_by_session_hour').get() as { hour: number | null };
  return hour === null ? today : localDay(hour);
}

/** 그날의 줄들. 키는 프로젝트, '' 는 그날 전체. 다시 셀 수 없는 날이면 null. */
function countDay(db: Database, day: string): Map<string, Sum> | null {
  const from = startOf(day);
  const end = startOf(addDays(day, 1));
  const range = { fromTs: from, toTs: end - 1 };
  const whole = from >= rawKeptFrom(db);
  if (!whole && db.query('SELECT 1 FROM day_totals WHERE day = ? LIMIT 1').get(day)) return null;

  // 기록하기 전의 날은 0 이 아니라 모름이다. 첫 기록이 정리로 지워졌을 수 있어 앞서 센 줄도 본다.
  const known = (column: string, first: string): boolean => db.query(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM day_totals WHERE day < ?2 AND ${column} IS NOT NULL) OR COALESCE((${first}), ?1) < ?1`).get(end, day) !== null;
  const has = {
    asks: whole && known('asks_mine', "SELECT MIN(timestamp) FROM requests WHERE type = 'prompt'"),
    files: whole && known('files_edited', "SELECT MIN(timestamp) FROM requests WHERE type = 'tool_call'"),
    tasks: whole && known('tasks_done', "SELECT MIN(timestamp) FROM claude_events WHERE event_type IN ('TaskCreated', 'TaskCompleted')"),
    failures: known('failures', whole ? 'SELECT MIN(timestamp) FROM claude_events' : 'SELECT MIN(hour) FROM tool_runs_by_hour'),
    stuck: whole && known('stuck', 'SELECT MIN(timestamp) FROM claude_events'),
    docs: known('doc_calls', 'SELECT MIN(hour_ts) * 1000 FROM stats_meta_usage_hourly'),
    missed: known('docs_missed', 'SELECT MIN(hour_ts) * 1000 FROM turn_hit_summary'),
  };

  const sums = new Map<string, Sum>();
  const sumOf = (project: string): Sum => sums.get(project) ?? sums.set(project, {
    models: new Map(), weight: 0, mine: 0, worker: 0, talks: 0, talksMine: 0, talksWorker: 0,
    asks: has.asks ? 0 : null, made: has.files ? new Set() : null, edited: has.files ? new Set() : null, tasks: has.tasks ? 0 : null,
    failures: has.failures ? 0 : null, stuck: has.stuck ? 0 : null, docCalls: has.docs ? 0 : null, docs: has.docs ? new Set() : null,
    missed: has.missed ? 0 : null,
  }).get(project)!;
  const sessionOf = sessionReader(db);
  /** 그날 전체와 그 대화의 프로젝트에 함께 더한다. */
  const add = (sessionId: string | null, put: (s: Sum) => void, projectName?: string | null): void => {
    const project = projectName ?? (sessionId ? sessionOf(sessionId).project : null);
    for (const p of project ? ['', project] : ['']) put(sumOf(p));
  };

  for (const [id, calls] of Map.groupBy(usageRows(db, from, end - 1, true), (c) => c.sessionId)) {
    const count = calls.reduce((n, c) => n + c.calls, 0);
    if (count <= 0) continue;
    const role = id ? sessionOf(id).role : null;
    add(id, (s) => {
      for (const c of calls) {
        const w = usageWeight(c);
        s.weight += w;
        if (role) s[role] += w;
        s.models.set(c.model ?? '', (s.models.get(c.model ?? '') ?? 0) + w);
      }
      if (!id) return;
      s.talks++;
      if (role === 'mine') s.talksMine++;
      if (role === 'worker') s.talksWorker++;
    });
  }

  if (has.asks) {
    const rows = db.query(`SELECT session_id AS id, COUNT(*) AS n FROM requests
      WHERE type = 'prompt' AND prompt_origin = 'human' AND timestamp >= ? AND timestamp < ? GROUP BY 1`).all(from, end) as Array<{ id: string; n: number }>;
    for (const r of rows) if (sessionOf(r.id).role === 'mine') add(r.id, (s) => { s.asks! += r.n; });
  }
  if (has.files) {
    const rows = db.query(`SELECT DISTINCT session_id AS id, tool_name AS tool, tool_detail AS path FROM requests
      WHERE type = 'tool_call' AND timestamp >= ? AND timestamp < ? AND event_type = 'tool'
        AND tool_name IN ('Write', 'Edit', 'MultiEdit', 'NotebookEdit') AND tool_detail <> ''`).all(from, end) as Array<{ id: string; tool: string; path: string }>;
    for (const r of rows) {
      if (isTemp(r.path)) continue;
      add(r.id, (s) => {
        s.edited!.add(r.path);
        if (r.tool === 'Write') s.made!.add(r.path);
      });
    }
  }
  if (has.tasks) {
    const rows = db.query(`SELECT session_id AS id, COUNT(DISTINCT task_id) AS n FROM claude_events
      WHERE event_type = 'TaskCompleted' AND timestamp >= ? AND timestamp < ? GROUP BY 1`).all(from, end) as Array<{ id: string; n: number }>;
    for (const r of rows) add(r.id, (s) => { s.tasks! += r.n; });
  }
  if (has.failures && whole) for (const f of getToolFailures(db, range)) add(f.session_id, (s) => { s.failures!++; });
  if (has.failures && !whole) {
    const rows = db.query(`SELECT session_id AS id, project_name AS project, SUM(failures) AS n FROM tool_runs_by_hour
      WHERE hour >= ? AND hour < ? AND failures > 0 GROUP BY 1, 2`).all(from, end) as Array<{ id: string; project: string | null; n: number }>;
    for (const r of rows) add(r.id, (s) => { s.failures! += r.n; }, r.project);
  }
  if (has.stuck) {
    for (const r of getFrictionSummary(db, { ...range, limit: FRICTION_MAX_LIMIT, repeatMin: STUCK_STREAK }).repeated_failures) add(r.session_id, (s) => { s.stuck!++; });
  }
  if (has.docs) {
    for (const r of docCalls(db, from, end)) {
      add(r.id, (s) => {
        s.docCalls! += r.n;
        s.docs!.add(r.doc);
      }, r.project);
    }
  }
  if (has.missed) {
    for (const r of missedBySession(db, from, end)) add(r.id, (s) => { s.missed! += r.n; });
  }
  return sums;
}

interface SessionOwner { project: string | null; role: 'mine' | 'worker' | null }

/** 대화의 프로젝트와 누가 열었나. 대화가 지워졌으면 시간 합계에 남은 프로젝트를 쓴다. */
function sessionReader(db: Database): (id: string) => SessionOwner {
  const sessionRow = db.query('SELECT project_name AS project, hub_role AS role FROM sessions WHERE id = ?');
  const copied = db.query('SELECT project_name AS project FROM usage_by_session_hour WHERE session_id = ? AND project_name IS NOT NULL LIMIT 1');
  const seen = new Map<string, SessionOwner>();
  return (id) => {
    let s = seen.get(id);
    if (!s) {
      const row = sessionRow.get(id) as { project: string | null; role: string | null } | null;
      s = row ? { project: row.project, role: row.role === 'worker' ? 'worker' : 'mine' }
        : { project: (copied.get(id) as { project: string } | null)?.project ?? null, role: null };
      seen.set(id, s);
    }
    return s;
  };
}

/** 그날 문서를 부른 것. 갈라 실행된(forked) 스킬도 있다. */
const docCalls = (db: Database, from: number, end: number): Array<{ id: string; project: string | null; doc: string; n: number }> => [
  ...db.query(`SELECT session_id AS id, project_name AS project, kind || ':' || name AS doc, SUM(calls) AS n FROM stats_meta_usage_hourly
    WHERE hour_ts >= ? AND hour_ts < ? AND calls > 0 GROUP BY 1, 2, 3`).all(from / 1000, end / 1000) as Array<{ id: string; project: string | null; doc: string; n: number }>,
  ...listForkedCalls(db, { fromTs: from, toTs: end - 1 }).map((c) => ({ id: c.session_id, project: c.project_name, doc: `skill:${c.name}`, n: 1 })),
];

/** 갈라 실행된 스킬을 뒤늦게 적은 뒤, 이미 센 날 가운데 그것이 있는 날의 부른 수만 다시 센다. */
export function recountDocCalls(db: Database): void {
  const sessionOf = sessionReader(db);
  const set = db.query('UPDATE day_totals SET doc_calls = ?3, docs_called = ?4 WHERE day = ?1 AND project_name = ?2 AND doc_calls IS NOT NULL');
  for (const day of new Set(listForkedCalls(db).map((c) => localDay(c.called_at)))) {
    const sums = new Map<string, { calls: number; docs: Set<string> }>();
    for (const { id, project, doc, n } of docCalls(db, startOf(day), startOf(addDays(day, 1)))) {
      for (const p of new Set(['', project ?? sessionOf(id).project ?? ''])) {
        const sum = sums.get(p) ?? { calls: 0, docs: new Set<string>() };
        sum.calls += n;
        sum.docs.add(doc);
        sums.set(p, sum);
      }
    }
    for (const [project, { calls, docs }] of sums) set.run(day, project, calls, docs.size);
  }
}

const missedBySession = (db: Database, from: number, end: number): Array<{ id: string; n: number }> =>
  db.query(`SELECT session_id AS id, COUNT(*) AS n FROM turn_hit_summary
    WHERE turn_at >= ? AND turn_at < ? AND verdict = 'manual' AND doc <> '' GROUP BY 1`).all(from, end) as Array<{ id: string; n: number }>;

/** 판정(turn_hit_summary)을 고친 뒤 이미 센 날의 놓침만 다시 센다. 판정이 남아 있지 않은 날은 그대로 둔다. */
export function recountMissedDocs(db: Database): void {
  const { first } = db.query('SELECT MIN(turn_at) AS first FROM turn_hit_summary').get() as { first: number | null };
  if (first === null) return;
  const sessionOf = sessionReader(db);
  const set = db.query('UPDATE day_totals SET docs_missed = ?3 WHERE day = ?1 AND project_name = ?2 AND docs_missed <> ?3');
  const days = db.query('SELECT day, json_group_array(project_name) AS projects FROM day_totals WHERE day >= ? AND docs_missed IS NOT NULL GROUP BY day ORDER BY day')
    .all(localDay(first)) as Array<{ day: string; projects: string }>;
  // 더 앞의 날도 센 적이 있으면 첫날의 판정은 일부가 지워진 것일 수 있다.
  const trimmed = db.query('SELECT 1 FROM day_totals WHERE day < ? AND docs_missed IS NOT NULL LIMIT 1').get(localDay(first)) !== null;
  for (const { day, projects } of days) {
    if (trimmed && day === localDay(first)) continue;
    const missed = new Map((JSON.parse(projects) as string[]).map((p) => [p, 0]));
    for (const { id, n } of missedBySession(db, startOf(day), startOf(addDays(day, 1)))) {
      for (const p of new Set(['', sessionOf(id).project ?? ''])) if (missed.has(p)) missed.set(p, missed.get(p)! + n);
    }
    for (const [project, n] of missed) set.run(day, project, n);
  }
}

function write(db: Database, day: string, sums: Map<string, Sum>): void {
  db.query('DELETE FROM day_totals WHERE day = ?').run(day);
  const insert = db.query(`INSERT INTO day_totals (day, project_name, weight, weight_mine, weight_worker, models, talks, talks_mine, talks_worker, asks_mine,
    files_made, files_edited, tasks_done, failures, stuck, docs_called, doc_calls, docs_missed, tz, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const [project, s] of sums) {
    const models = Object.fromEntries([...s.models].map(([m, w]) => [m, round(w, 2)]));
    insert.run(day, project, round(s.weight, 2), round(s.mine, 2), round(s.worker, 2), JSON.stringify(models), s.talks, s.talksMine, s.talksWorker,
      s.asks, s.made?.size ?? null, s.edited?.size ?? null, s.tasks, s.failures, s.stuck, s.docs?.size ?? null, s.docCalls, s.missed, tz, Date.now());
  }
}
