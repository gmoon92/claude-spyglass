/**
 * 훅의 시간을 모은 표(Migration 104)에 쓰고 지운다. 무엇을 어떻게 세는지는 server hook-times/tally.ts.
 *
 * 호출 흐름: server hook-times/count.ts(쓰기 Worker) → putHookRuns / session/retention.ts → forgetHookToolsBefore
 */
import { createHash } from 'node:crypto';
import type { Database } from 'bun:sqlite';
import { decodeText, encodeText } from '../../payload-codec';
import { getActiveKey, shouldEncrypt } from '../../runtime/encryption';
import { localDay } from '../find';
import { setMetadata } from '../metadata';

/** 지난 30일을 한 번 다 모았다는 표시. */
export const HOOK_RUNS_FILLED_KEY = 'hook_runs_filled';
const KEEP_MS = 30 * 24 * 60 * 60_000;
const SLOW_MAX = 3;

type Slow = [at: number, ms: number, late: 0 | 1];
export interface HookDayRow {
  event: string; tool: string; /** 비밀번호와 키를 가린 글. */ command: string;
  day: string; runs: number; late: number; due: number; ms: number[]; saved: number; slow: Slow[];
}
export interface HookStep { path: string; sessionId: string; offset: number; state: string; hooks: HookDayRow[]; waits: Map<string, number> }

const sealKey = (): Buffer | null => (shouldEncrypt() ? getActiveKey() : null);

/** 이 파일을 어디까지 읽었나. 처음이거나 중간값을 풀 수 없으면 null — 처음부터 다시 읽는다. */
export function getHookFile(db: Database, path: string): { offset: number; state: string } | null {
  const row = db.query('SELECT offset, state, state_algo FROM hook_files WHERE path = ?').get(path) as { offset: number; state: string; state_algo: string | null } | null;
  return row && { offset: row.offset, state: decodeText(row.state, row.state_algo, getActiveKey())! };
}

/** 대화마다의 기록 파일. since 가 있으면 그 뒤로 기록이 온 대화만. */
export function talkPaths(db: Database, since: number | null): Array<{ sessionId: string; path: string }> {
  const talks = since === null ? 'SELECT id FROM sessions' : 'SELECT DISTINCT session_id AS id FROM claude_events WHERE timestamp >= ?';
  const rows = db.query(`SELECT t.id AS sessionId, (SELECT transcript_path FROM claude_events
      WHERE session_id = t.id AND transcript_path IS NOT NULL ORDER BY timestamp DESC LIMIT 1) AS path FROM (${talks}) t`)
    .all(...(since === null ? [] : [since])) as Array<{ sessionId: string; path: string | null }>;
  return rows.flatMap((r) => (r.path?.endsWith('.jsonl') ? [{ sessionId: r.sessionId, path: r.path }] : []));
}

/** 센 것과 읽은 자리를 함께 적는다. */
export function putHookRuns(db: Database, step: HookStep, now: number): void {
  const key = sealKey();
  const state = encodeText(step.state, key);
  const before = db.query('SELECT slow FROM hook_runs WHERE hook_id = ? AND day = ? AND session_id = ?');
  const put = db.query(`INSERT INTO hook_runs (hook_id, day, session_id, runs, late, due, ms, saved, slow) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
    ON CONFLICT (hook_id, day, session_id) DO UPDATE SET runs = runs + excluded.runs, late = late + excluded.late, due = due + excluded.due,
      ms = ms || CASE WHEN ms = '' OR excluded.ms = '' THEN '' ELSE ',' END || excluded.ms, saved = saved + excluded.saved, slow = excluded.slow`);
  const wait = db.query('INSERT INTO hook_waits (day, session_id, ms) VALUES (?, ?, ?) ON CONFLICT (day, session_id) DO UPDATE SET ms = ms + excluded.ms');
  db.transaction(() => {
    for (const h of step.hooks) {
      const id = hookId(db, h, key);
      const old = before.get(id, h.day, step.sessionId) as { slow: string } | null;
      const slow = [...(old ? JSON.parse(old.slow) as Slow[] : []), ...h.slow].sort((a, b) => b[1] - a[1]).slice(0, SLOW_MAX);
      put.run(id, h.day, step.sessionId, h.runs, h.late, h.due, h.ms.join(','), h.saved, JSON.stringify(slow));
    }
    for (const [day, ms] of step.waits) wait.run(day, step.sessionId, ms);
    db.query(`INSERT OR REPLACE INTO hook_files (path, session_id, offset, state, state_algo, read_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(step.path, step.sessionId, step.offset, state.value, state.algo ?? null, now);
  }).immediate();
}

function hookId(db: Database, { event, tool, command }: HookDayRow, key: Buffer | null): number {
  const print = createHash('sha256').update(`${event}\n${tool}\n${command}`).digest('base64url').slice(0, 22);
  const known = db.query('SELECT id FROM hook_names WHERE key = ?').get(print) as { id: number } | null;
  if (known) return known.id;
  const sealed = encodeText(command, key);
  return (db.query('INSERT INTO hook_names (key, event, tool, command, command_algo) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .get(print, event, tool, sealed.value, sealed.algo ?? null) as { id: number }).id;
}

const filled = new WeakSet<Database>();
export function markHookRunsFilled(db: Database): void {
  if (filled.has(db)) return;
  setMetadata(db, HOOK_RUNS_FILLED_KEY, '1');
  filled.add(db);
}

/** 원본을 지울 때 함께 지운다. 읽은 자리는 파일이 30일 동안 그대로일 때만 지운다 — 먼저 지우면 처음부터 다시 세어 값이 겹친다. */
export function forgetHookToolsBefore(db: Database, beforeTimestamp: number): void {
  const day = localDay(beforeTimestamp);
  db.run('DELETE FROM hook_runs WHERE day < ?', [day]);
  db.run('DELETE FROM hook_waits WHERE day < ?', [day]);
  db.run('DELETE FROM hook_names WHERE id NOT IN (SELECT hook_id FROM hook_runs)');
  db.run('DELETE FROM hook_files WHERE read_at < ?', [beforeTimestamp - KEEP_MS]);
  db.run('DELETE FROM talk_tools WHERE at < ?', [beforeTimestamp]);
}
