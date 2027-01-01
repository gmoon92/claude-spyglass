/** 대화가 만들고 고친 파일(K24). 기록은 모두 지어냈다. */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { FIND_RECOUNT } from '../queries/find-texts';
import { createRequest } from '../queries/request/write';
import { getTalkFiles, isTalkFile } from '../queries/talk-files';
import { drainRecountQueue } from '../queries/usage/recount-queue';

let db: Database;
let seq = 0;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('a', 'p', 1), ('b', 'p', 1)");
});
afterEach(() => db.close());

const call = (at: number, tool_name: string, tool_detail: string | undefined, { response, event_type = 'tool', session = 'a', input = {} }: { response?: object; event_type?: string; session?: string; input?: object } = {}): void => {
  createRequest(db, { id: `r${seq++}`, session_id: session, turn_id: `t${at}`, timestamp: at, type: 'tool_call', event_type, tool_name, tool_detail, payload: JSON.stringify({ tool_input: input, tool_response: response }) });
};

it('파일마다 한 줄로 묶고, 새로 만든 것과 덮어쓴 것을 가린다', () => {
  call(1, 'Write', '/repo/new.md', { response: { type: 'create' } });
  call(2, 'Edit', '/repo/new.md');
  call(3, 'Write', '/repo/old.md', { response: { type: 'update' } });
  call(4, 'Write', '/repo/unknown.md');
  expect(getTalkFiles(db, 'a').rows).toEqual([
    { path: '/repo/unknown.md', made: false, changes: 1, at: 4, turnId: 't4' },
    { path: '/repo/old.md', made: false, changes: 1, at: 3, turnId: 't3' },
    { path: '/repo/new.md', made: true, changes: 2, at: 2, turnId: 't2' },
  ]);
});

it('막힌 편집, 읽기, 온전하지 않은 경로, 다른 대화의 것은 없다', () => {
  call(1, 'Edit', '/repo/blocked.md', { event_type: 'pre_tool' });
  call(2, 'Read', '/repo/read.md');
  call(4, 'Edit', 'notes.md');
  call(5, 'Edit', '/repo/other.md', { session: 'b' });
  expect(getTalkFiles(db, 'a')).toEqual({ rows: [], temp: 0 });
  expect([isTalkFile(db, 'a', '/repo/other.md'), isTalkFile(db, 'b', '/repo/other.md')]).toEqual([false, true]);
});

it('임시 폴더의 파일은 빼고, 파일마다 한 번씩만 센다', () => {
  call(1, 'Write', '/private/tmp/x.md', { response: { type: 'create' } });
  call(2, 'Edit', '/private/tmp/x.md');
  call(3, 'Write', '/repo/.tmp/y.md');
  call(4, 'Edit', '/repo/a.md');
  const { rows, temp } = getTalkFiles(db, 'a');
  expect([rows.map((f) => f.path), temp]).toEqual([['/repo/a.md'], 2]);
});

it('노트북도 잡힌다', () => {
  call(1, 'NotebookEdit', undefined, { input: { notebook_path: '/repo/a.ipynb' } });
  drainRecountQueue(db, [FIND_RECOUNT], 10_000, (_kind, err) => { if (err) throw err; });
  expect(getTalkFiles(db, 'a').rows.map((f) => f.path)).toEqual(['/repo/a.ipynb']);
  expect(isTalkFile(db, 'a', '/repo/a.ipynb')).toBe(true);
});
