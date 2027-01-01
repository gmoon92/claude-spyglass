/**
 * 훅의 시간 모으기 — 이어 읽어도 두 번 세지 않는가, 쓰는 중인 줄을 기다리는가, 끝까지 간 값이 답에 나오는가.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent, createSession, getHookTools, runMigrations } from '@spyglass/storage';
import { countHookRuns } from '../count';

const MIN = 60_000;
let dir: string;
let path: string;
let db: Database;
let now: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hook-times-'));
  path = join(dir, 'talk-a.jsonl');
  now = Date.now();
  db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 'talk-a', project_name: 'sample', started_at: now - MIN });
  createEvent(db, { event_id: 'e1', event_type: 'SessionStart', session_id: 'talk-a', transcript_path: path, timestamp: now - MIN, payload: '{}' });
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const run = (i: number, ms: number, command = 'format.sh'): string => {
  const timestamp = new Date(now - 30 * MIN + i * 5_000).toISOString();
  const use = { timestamp, message: { id: `m${i}`, content: [{ type: 'tool_use', id: `t${i}`, name: 'Edit' }] } };
  const done = { timestamp: new Date(Date.parse(timestamp) + ms).toISOString(), attachment: { type: 'hook_success', hookEvent: 'PreToolUse', hookName: 'PreToolUse:Edit', toolUseID: `t${i}`, command, durationMs: ms } };
  return `${JSON.stringify(use)}\n${JSON.stringify(done)}\n`;
};
const drain = (at: number): void => { for (let i = 0; i < 20 && !countHookRuns(db, at); i++); };
const times = () => getHookTools(db, now).hooks[0]?.times;

it('이어진 만큼만 더 센다. 바뀐 것이 없으면 값이 그대로다', () => {
  writeFileSync(path, Array.from({ length: 30 }, (_, i) => run(i, 100)).join(''));
  drain(now);
  expect(times()).toMatchObject({ runs: 30, median: 100, top: 100, total: 3_000 });
  drain(now + 2 * MIN);
  expect(times()!.runs).toBe(30);
  appendFileSync(path, run(30, 900));
  createEvent(db, { event_id: 'e2', event_type: 'Stop', session_id: 'talk-a', transcript_path: path, timestamp: now + 3 * MIN, payload: '{}' });
  drain(now + 4 * MIN);
  expect(times()).toMatchObject({ runs: 31, median: 100, top: 900, total: 3_900 });
});

it('쓰는 중인 마지막 줄은 다 적힌 뒤에 센다', () => {
  const [use, done] = run(30, 200).split('\n');
  writeFileSync(path, Array.from({ length: 30 }, (_, i) => run(i, 100)).join('') + `${use}\n${done!.slice(0, 40)}`);
  drain(now);
  expect(times()!.runs).toBe(30);
  appendFileSync(path, `${done!.slice(40)}\n`);
  createEvent(db, { event_id: 'e2', event_type: 'Stop', session_id: 'talk-a', transcript_path: path, timestamp: now + 3 * MIN, payload: '{}' });
  drain(now + 4 * MIN);
  expect(times()!.runs).toBe(31);
});

it('대화의 끝에 남은 묶음은 파일이 더 길어지지 않아도 10분 뒤에 센다', () => {
  writeFileSync(path, run(0, 300) + run(1, 400));
  const last = new Date(now).toISOString();
  appendFileSync(path, `${JSON.stringify({ timestamp: last, attachment: { type: 'hook_success', hookEvent: 'Stop', hookName: 'Stop', toolUseID: 's', command: 'format.sh', durationMs: 50 } })}\n`);
  const stops = () => (db.query("SELECT COALESCE(SUM(runs), 0) AS n FROM hook_runs JOIN hook_names ON id = hook_id WHERE event = 'Stop'").get() as { n: number }).n;
  drain(now + 1_000);
  expect(stops()).toBe(0);
  for (const min of [2, 5, 9, 11, 13]) drain(now + min * MIN);
  expect(stops()).toBe(1);
});

it('기록 파일이 없어도 멈추지 않고, 다 모았다고 말한다', () => {
  expect(getHookTools(db, now).filling).toBe(true);
  drain(now);
  expect(getHookTools(db, now)).toMatchObject({ filling: false, hooks: [], waited: 0, top: 0 });
});
