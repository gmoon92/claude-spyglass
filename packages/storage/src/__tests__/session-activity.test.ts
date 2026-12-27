/**
 * getSessionActivity — 세션 한 일 요약(F08, ADR-007): 파일 수정 수·명령 수·웹 조회 수·활동 시간.
 *
 *  - files_edited: Edit·Write·MultiEdit 의 tool_detail(file_path) 중복 제거 수. 경로 원문은 돌려주지 않는다(CON-024).
 *  - commands: Bash, web: WebFetch·WebSearch 호출 수. 완료된 호출만(pre_tool 행 제외).
 *  - duration_ms: 그 세션 첫·마지막 기록 시각 차이.
 *  - 기록이 하나도 없는 세션은 맵에서 빠진다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { getSessionActivity } from '../queries/session/activity';
import { TOOL_CALLS_COVERED_KEY } from '../queries/request/tool-calls';
import { setMetadata } from '../queries/metadata';

const T0 = Date.UTC(2026, 11, 10, 3);
let dir: string;
let db: Database;
let seq = 0;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-activity-'));
  db = new Database(join(dir, 'spyglass.db'));
  runMigrations(db);
  for (const id of ['s1', 's2', 'empty']) createSession(db, { id, project_name: 'p', started_at: T0 });
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

function tool(session: string, ts: number, name: string, detail?: string, eventType = 'tool'): void {
  createRequest(db, { id: `r${++seq}`, session_id: session, timestamp: ts, type: 'tool_call', event_type: eventType, tool_name: name, tool_detail: detail });
}

describe('getSessionActivity', () => {
  it('파일은 중복 제거, 명령·웹은 호출 수, 시간은 첫·마지막 차이', () => {
    createRequest(db, { id: 'p1', session_id: 's1', timestamp: T0, type: 'prompt', event_type: 'prompt' });
    tool('s1', T0 + 1_000, 'Edit', '/repo/a.ts');
    tool('s1', T0 + 2_000, 'Edit', '/repo/a.ts');       // 같은 파일 — 한 번
    tool('s1', T0 + 3_000, 'Write', '/repo/b.ts');
    tool('s1', T0 + 4_000, 'MultiEdit', '/repo/c.ts');
    tool('s1', T0 + 5_000, 'Read', '/repo/d.ts');        // 읽기는 수정이 아니다
    tool('s1', T0 + 6_000, 'Bash', 'git status');
    tool('s1', T0 + 7_000, 'Bash', 'git status');
    tool('s1', T0 + 8_000, 'WebFetch', 'https://x');
    tool('s1', T0 + 9_000, 'WebSearch', 'q');
    tool('s1', T0 + 9_500, 'Bash', 'ls', 'pre_tool');    // 진행 중(완료 아님) — 세지 않는다
    tool('s1', T0 + 9_600, 'Edit', '/repo/e.ts', 'pre_tool');
    tool('s2', T0 + 100, 'Read', '/x');
    const expected = {
      s1: { files_edited: 3, commands: 2, web: 2, duration_ms: 9_600 },
      s2: { files_edited: 0, commands: 0, web: 0, duration_ms: 0 },
    };
    expect(getSessionActivity(db, ['s1', 's2', 'empty', 'nope'])).toEqual(expected);
    // 좁은 사본(tool_calls)을 아직 이 기간까지 채우지 않았으면 원본에서 센다.
    db.run('DELETE FROM tool_calls');
    setMetadata(db, TOOL_CALLS_COVERED_KEY, String(T0 + 5_000));
    expect(getSessionActivity(db, ['s1', 's2', 'empty', 'nope'])).toEqual(expected);
  });

  it('경로 원문을 돌려주지 않는다', () => {
    tool('s1', T0, 'Edit', '/Users/secret/plan.md');
    expect(JSON.stringify(getSessionActivity(db, ['s1']))).not.toContain('secret');
  });

  it('요청 행은 수정한 파일의 것만 찾아 읽는다', () => {
    tool('s1', T0, 'Bash', 'ls');
    const query = db.query.bind(db);
    const plans: string[] = [];
    db.query = ((sql: string) => {
      const st = query(sql);
      return { get: (...a: never[]) => st.get(...a), all: (...a: never[]) => { plans.push(...(query(`EXPLAIN QUERY PLAN ${sql}`).all(...a) as Array<{ detail: string }>).map((p) => p.detail)); return st.all(...a); } };
    }) as typeof db.query;
    getSessionActivity(db, ['s1']);
    const onRequests = plans.filter((p) => /\b(requests|r)\b/.test(p) && !p.includes('COVERING INDEX'));
    expect([...new Set(onRequests)]).toEqual([expect.stringMatching(/^SEARCH r USING INDEX sqlite_autoindex_requests_1 \(id=\?\)/)]);
    expect(plans.some((p) => p.startsWith('SEARCH t USING PRIMARY KEY (timestamp>?)'))).toBe(true);
  });

  it('빈 목록은 빈 맵', () => {
    expect(getSessionActivity(db, [])).toEqual({});
  });
});
