/** 대화가 만들고 고친 파일(K24). 기록은 모두 지어냈다. */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { FIND_RECOUNT } from '../queries/find-texts';
import { createRequest } from '../queries/request/write';
import { countEditedFiles, getTalkFiles, isTalkFile } from '../queries/talk-files';
import { drainRecountQueue } from '../queries/usage/recount-queue';

let db: Database;
let seq = 0;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('a', 'p', 1), ('b', 'p', 1)");
});
afterEach(() => db.close());

const call = (at: number, tool_name: string, tool_detail: string | undefined, { response, event_type = 'tool', session = 'a', input = {}, agent_id }: { response?: object; event_type?: string; session?: string; input?: object; agent_id?: string } = {}): void => {
  createRequest(db, { id: `r${seq++}`, session_id: session, turn_id: `t${at}`, timestamp: at, type: 'tool_call', event_type, tool_name, tool_detail, agent_id, payload: JSON.stringify({ tool_input: input, tool_response: response }) });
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

it('그림 아래의 수는 목록의 줄 수와 같다', () => {
  const same = (session: string, ...turns: string[]): [number, number, number] => [countEditedFiles(db, session), getTalkFiles(db, session).rows.length, countEditedFiles(db, session, turns)];
  call(1, 'Write', '/repo/a.ts');
  call(2, 'Edit', '/repo/a.ts');
  call(3, 'Edit', '/repo/b.ts', { agent_id: 'sub' });
  call(4, 'NotebookEdit', undefined, { input: { notebook_path: '/repo/c.ipynb' } });
  call(5, 'NotebookEdit', undefined, { input: { notebook_path: '/repo/d.ipynb' } });
  call(6, 'Write', '/var/folders/x/made.py');
  call(7, 'Write', '/private/tmp/y.py');
  call(8, 'Edit', 'notes.md');
  call(9, 'Edit', '/repo/blocked.ts', { event_type: 'pre_tool' });
  call(10, 'Read', '/repo/read.ts');
  call(11, 'Edit', '/var/folders/x/only.py', { session: 'b' });
  call(12, 'Write', '/var/folders/x/more.py');
  drainRecountQueue(db, [FIND_RECOUNT], 10_000, (_kind, err) => { if (err) throw err; });
  expect([same('a', 't2', 't5'), same('b', 't11'), same('none')]).toEqual([[4, 4, 2], [0, 0, 0], [0, 0, 0]]);
});
