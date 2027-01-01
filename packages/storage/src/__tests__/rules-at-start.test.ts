/** 대화를 열 때 실린 규칙 파일 — 대화마다 한 번만 세고, 작업 복사본은 뺀다. */
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createEvent, getRulesAtStart, runMigrations } from '../index';

let db: Database;
let seq = 0;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

const load = (session: string, path: string, at = 1000, reason = 'session_start'): void => {
  createEvent(db, {
    event_id: `e${++seq}`, event_type: 'InstructionsLoaded', session_id: session, timestamp: at,
    payload: JSON.stringify({ file_path: path, load_reason: reason }),
  });
};
const root = (path: string): void => {
  db.query("INSERT INTO meta_documents (type, name, source, source_root, file_path, first_seen_at, last_seen_at) VALUES ('skill', ?, 'projectSettings', ?, ?, 0, 0)")
    .run(`s${++seq}`, path, `${path}/.claude/skills/s/SKILL.md`);
};

test('많이 실린 것부터. 한 대화에서 두 번 실려도 하나이고, 압축이나 파일을 열 때 실린 것은 세지 않는다', () => {
  load('s1', '/w/shop/CLAUDE.md', 3000);
  load('s1', '/w/shop/CLAUDE.md', 4000);
  load('s2', '/w/shop/CLAUDE.md', 5000);
  load('s2', '/w/shop/.claude/rules/style.md', 5000);
  load('s3', '/w/shop/CLAUDE.md', 2000, 'compact');
  load('s3', '/w/shop/.claude/rules/java.md', 6000, 'path_glob_match');
  expect(getRulesAtStart(db, { from: 0, to: 9000 })).toEqual([
    { path: '/w/shop/CLAUDE.md', sessions: 2, since: 3000 },
    { path: '/w/shop/.claude/rules/style.md', sessions: 1, since: 5000 },
  ]);
  expect(getRulesAtStart(db, { from: 4500, to: 9000 }).find((r) => r.path === '/w/shop/CLAUDE.md')).toEqual({ path: '/w/shop/CLAUDE.md', sessions: 1, since: 5000 });
});

test('다른 프로젝트 안의 점 폴더에 든 작업 복사본은 뺀다. 규칙 폴더와 점 폴더에 둔 프로젝트는 남는다', () => {
  root('/w/shop');
  root('/w/.dotfiles/tools');
  load('s1', '/w/shop/.worktrees/fix/CLAUDE.md');
  load('s1', '/w/shop/.claude/.tmp/copy/.claude/rules/style.md');
  load('s1', '/w/shop/.claude/rules/local/style.md');
  load('s1', '/w/shop/.claude/CLAUDE.md');
  load('s1', '/w/shop/docs/CLAUDE.md');
  load('s1', '/w/.dotfiles/tools/CLAUDE.md');
  expect(getRulesAtStart(db, { from: 0, to: 9000 }).map((r) => r.path).sort()).toEqual([
    '/w/.dotfiles/tools/CLAUDE.md', '/w/shop/.claude/CLAUDE.md', '/w/shop/.claude/rules/local/style.md', '/w/shop/docs/CLAUDE.md',
  ]);
});
