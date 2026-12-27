/**
 * hit-rate/compactions — 고른 세션들의 압축 시각, 그리고 판정 입력 조회가 기간 안 모든 요청을 훑지 않는지
 */

import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createEvent } from '../queries/event';
import { archiveOldData } from '../archive/migrate-to-archive';
import { FileArchiveStore, getArchiveDir } from '../archive';
import { listCompactionTimes } from '../queries/hit-rate/compactions';
import { listHitRateEvents } from '../queries/hit-rate/events';

const DAY = 86_400_000;
let tmpDir: string;
let db: Database;
beforeAll(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'spyglass-compactions-'));
  db = new Database(join(tmpDir, 'test.db'));
  runMigrations(db);
});
beforeEach(() => {
  db.run('DELETE FROM claude_events');
  db.run('DELETE FROM archive_index');
});
afterAll(() => {
  db.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

let seq = 0;
const event = (type: string, session: string, ts: number, source?: string): void =>
  createEvent(db, { event_id: `e${(seq += 1)}`, event_type: type, session_id: session, timestamp: ts, payload: '{}', source } as never);
const times = (from: number, to: number, sessions: string[]) =>
  listCompactionTimes(db, { fromTs: from, toTs: to }, sessions).map((c) => `${c.session_id}@${c.at / DAY}`).sort();

function seed(): void {
  event('PreCompact', 's1', DAY * 10);
  event('SessionStart', 's1', DAY * 11, 'compact');
  event('SessionStart', 's1', DAY * 12, 'startup');
  event('PostCompact', 's2', DAY * 50);
  event('Stop', 's1', DAY * 51);
  event('PreCompact', 'other', DAY * 52);
  event('PreCompact', 's1', DAY * 60);
}

/** 조회를 부르는 동안 준비한 문장들의 실행 계획. */
function plansOf(run: () => void, pick: RegExp): string {
  const query = spyOn(db, 'query');
  run();
  const sql = query.mock.calls.map(([q]) => q).filter((q) => pick.test(q));
  query.mockRestore();
  expect(sql.length).toBeGreaterThan(0);
  return sql.flatMap((q) => (db.query(`EXPLAIN QUERY PLAN ${q}`).all() as Array<{ detail: string }>).map((r) => r.detail)).join('\n');
}

describe('listCompactionTimes', () => {
  test('고른 세션의 압축 이벤트만 — 압축이 아닌 SessionStart 는 빼고 기간 양 끝은 넣는다', () => {
    seed();
    expect(times(0, DAY * 99, ['s1', 's2', 's1'])).toEqual(['s1@10', 's1@11', 's1@60', 's2@50']);
    expect(times(DAY * 11, DAY * 50, ['s1', 's2'])).toEqual(['s1@11', 's2@50']);
    expect(times(0, DAY * 99, [])).toEqual([]);
  });

  test('보관 파일로 나간 압축도 센다', () => {
    seed();
    archiveOldData(db, { safeArchiveTs: DAY * 20, store: new FileArchiveStore(getArchiveDir(db)) });
    expect(times(0, DAY * 99, ['s1', 's2'])).toEqual(['s1@10', 's1@11', 's1@60', 's2@50']);
  });

  test('세션 수와 상관없이 한 번 묻고, 종류·시각 색인으로 찾으며 원문은 읽지 않는다', () => {
    seed();
    const query = spyOn(db, 'query');
    listCompactionTimes(db, { fromTs: 0, toTs: DAY * 99 }, ['s1', 's2', 's3', 's4']);
    const sql = query.mock.calls.map(([q]) => q).filter((q) => q.includes('FROM claude_events'));
    query.mockRestore();
    expect(sql).toHaveLength(1);
    expect(sql[0]).not.toMatch(/\*|payload/);
    expect(plansOf(() => times(0, DAY * 99, ['s1']), /FROM claude_events/)).toContain('idx_events_type_time');
  });
});

describe('listHitRateEvents — 읽는 양', () => {
  const run = (sessionId?: string) => () => void listHitRateEvents(db, { fromTs: 0, toTs: DAY * 99, sessionId });

  test('Skill 호출은 부분 색인으로 찾는다. 세션 하나면 세션·시각 색인으로', () => {
    expect(plansOf(run(), /tool_name = 'Skill'/)).toContain('idx_requests_meta_doc');
    expect(plansOf(run('s1'), /tool_name = 'Skill'/)).toContain('(session_id=? AND timestamp>');
  });

  test('출처가 저장된 프롬프트는 원문 표를 찾아가지 않는다', () => {
    const query = spyOn(db, 'query');
    run()();
    const sql = query.mock.calls.map(([q]) => q).find((q) => q.includes("r.type = 'prompt'"))!;
    query.mockRestore();
    // 원문 표를 찾기 전에 출처를 먼저 본다 — 조인 조건 안에 있어야 행마다 찾아가지 않는다.
    expect(sql).toMatch(/LEFT JOIN request_payloads p ON r\.prompt_origin IS NULL AND/);
  });
});
