/**
 * 가리기 고정 별칭 번호 (4.17 E5, Migration 081, 기획 대장 결정 — 한 번 준 번호는 바꾸지 않는다).
 *
 * 고정하는 것:
 *  - 081 이 기존 세션에 시작 순서(started_at, id)로 1부터 번호를 채우고, 프로젝트는 처음 기록된 순서로 채운다.
 *  - 새 세션은 createSession 에서 다음 번호를 받는다. 이미 있는 세션을 다시 만들어도 번호는 그대로.
 *  - 지워진 세션의 번호는 다시 쓰지 않는다(가장 큰 번호를 지워도 다음 세션이 그 번호를 받지 않는다).
 *  - 새 프로젝트 이름은 처음 기록될 때 다음 프로젝트 번호를 받는다.
 *  - projectAliasNumber: 합쳐진 이름(project_aliases)은 대표 이름의 번호.
 *  - 메타 문서 위치(카탈로그 스캔 upsertMetaDocument)의 프로젝트 이름도 같은 카운터로 번호를 받는다 —
 *    세션이 없는 프로젝트(전역 위치·기간 밖)도 문서 건강 위치 칸을 '프로젝트 n' 으로 가릴 수 있게(5.0.1 E5 빈틈).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runMigrations } from '../migrator';
import { createSession } from '../queries/session/write';
import { projectAliasNumbers } from '../queries/alias-numbers';
import { upsertProjectAlias } from '../queries/project-alias';
import { upsertMetaDocument } from '../queries/meta-document';

let db: Database;
beforeEach(() => { db = new Database(':memory:'); runMigrations(db); });
afterEach(() => db.close());

const aliasOf = (id: string) => (db.query('SELECT alias_no FROM sessions WHERE id = ?').get(id) as { alias_no: number | null }).alias_no;

describe('Migration 081 — 기존 행 채우기', () => {
  const SQL = readFileSync(join(import.meta.dir, '../../migrations/081-alias-numbers.sql'), 'utf8');

  test('세션은 시작 순서, 프로젝트는 처음 기록 순서로 1부터, 카운터는 마지막 번호', () => {
    db.run('UPDATE sessions SET alias_no = NULL');
    db.run('DELETE FROM project_alias_numbers');
    db.run('DELETE FROM alias_counters');
    db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('c', 'beta', 300), ('a', 'alpha', 100), ('b', 'beta', 100)");
    for (const stmt of SQL.split(';').map((s) => s.replace(/--[^\n]*/g, '').trim()).filter(Boolean)) {
      if (/^ALTER TABLE|^CREATE (UNIQUE )?INDEX|^CREATE TABLE IF/i.test(stmt)) continue; // 이미 runMigrations 가 만든 구조(임시 표는 돈다)
      db.run(stmt);
    }
    expect(['a', 'b', 'c'].map(aliasOf)).toEqual([1, 2, 3]);
    expect(projectAliasNumbers(db)).toEqual(new Map([['alpha', 1], ['beta', 2]]));
    expect(db.query("SELECT kind, last_no FROM alias_counters ORDER BY kind").all()).toEqual([
      { kind: 'project', last_no: 2 }, { kind: 'session', last_no: 3 },
    ]);
  });
});

describe('createSession — 처음 기록될 때 번호', () => {
  test('새 세션은 다음 번호, 다시 만들어도 그대로', () => {
    createSession(db, { id: 's1', project_name: 'alpha', started_at: 1 });
    createSession(db, { id: 's2', project_name: 'alpha', started_at: 2 });
    createSession(db, { id: 's1', project_name: 'alpha', started_at: 1 });
    expect([aliasOf('s1'), aliasOf('s2')]).toEqual([1, 2]);
  });

  test('가장 큰 번호를 지워도 다음 세션은 그 번호를 받지 않는다', () => {
    createSession(db, { id: 's1', project_name: 'alpha', started_at: 1 });
    createSession(db, { id: 's2', project_name: 'alpha', started_at: 2 });
    db.run("DELETE FROM sessions WHERE id = 's2'");
    createSession(db, { id: 's3', project_name: 'alpha', started_at: 3 });
    expect(aliasOf('s3')).toBe(3);
  });

  test('새 프로젝트 이름은 다음 프로젝트 번호를 받는다', () => {
    createSession(db, { id: 's1', project_name: 'alpha', started_at: 1 });
    createSession(db, { id: 's2', project_name: 'beta', started_at: 2 });
    createSession(db, { id: 's3', project_name: 'alpha', started_at: 3 });
    expect(projectAliasNumbers(db)).toEqual(new Map([['alpha', 1], ['beta', 2]]));
  });

  test('합쳐진 이름은 대표 이름의 번호', () => {
    createSession(db, { id: 's1', project_name: 'alpha', started_at: 1 });
    createSession(db, { id: 's2', project_name: 'alpha-old', started_at: 2 });
    upsertProjectAlias(db, { alias: 'alpha-old', project_name: 'alpha' });
    const nums = projectAliasNumbers(db);
    expect(nums.get('alpha-old')).toBe(1);
    expect(nums.get('alpha')).toBe(1);
  });
});

describe('upsertMetaDocument — 문서 위치 프로젝트에도 번호', () => {
  const doc = (name: string, root: string | null, source: 'projectSettings' | 'userSettings' = 'projectSettings') =>
    upsertMetaDocument(db, { type: 'skill', name, source, source_root: root, file_path: null, description: null, user_invocable: false, frontmatter_json: null, seen_at: 10 });

  test('세션이 없는 프로젝트의 위치는 루트 마지막 폴더 이름으로 다음 번호를 받는다', () => {
    createSession(db, { id: 's1', project_name: 'alpha', started_at: 1 });
    doc('commit', '/work/lonely');
    expect(projectAliasNumbers(db)).toEqual(new Map([['alpha', 1], ['lonely', 2]]));
  });

  test('이미 번호가 있는 프로젝트는 그대로, 다시 스캔해도 카운터를 올리지 않는다', () => {
    createSession(db, { id: 's1', project_name: 'alpha', started_at: 1 });
    doc('commit', '/work/alpha');
    doc('commit', '/work/alpha');
    doc('push', '/work/alpha');
    expect(projectAliasNumbers(db)).toEqual(new Map([['alpha', 1]]));
    expect(db.query("SELECT last_no FROM alias_counters WHERE kind = 'project'").get()).toEqual({ last_no: 1 });
  });

  test('위치 다음에 같은 이름으로 세션이 생겨도 번호는 바뀌지 않는다', () => {
    doc('commit', '/work/lonely');
    createSession(db, { id: 's1', project_name: 'lonely', started_at: 1 });
    expect(projectAliasNumbers(db).get('lonely')).toBe(1);
  });

  test('루트가 없는 위치(내장·플러그인)는 번호를 주지 않는다', () => {
    upsertMetaDocument(db, { type: 'skill', name: 'x', source: 'built-in', source_root: null, file_path: null, description: null, user_invocable: false, frontmatter_json: null, seen_at: 10 });
    expect(projectAliasNumbers(db).size).toBe(0);
  });
});
