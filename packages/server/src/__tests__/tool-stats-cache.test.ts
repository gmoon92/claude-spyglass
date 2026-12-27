/**
 * 전체 기간 도구 통계 캐시 — /api/stats/tools 와 /api/dashboard 가 0.2초짜리 집계를 30초에 한 번만 하는지.
 */

import { describe, it, expect, beforeEach, afterEach, setSystemTime } from 'bun:test';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { clearToolStatsCache, getAllTimeToolStats } from '../routes/tool-stats-cache';

const NOW = 1_800_000_000_000;
let paths: string[] = [];
let dbs: SpyglassDatabase[] = [];

function open(): SpyglassDatabase {
  const path = join(tmpdir(), `spyglass-tool-cache-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`);
  const db = new SpyglassDatabase({ dbPath: path, autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'p', started_at: NOW });
  paths.push(path);
  dbs.push(db);
  return db;
}

function call(db: SpyglassDatabase, id: string, tool: string): void {
  createRequest(db.instance, {
    id, session_id: 's1', timestamp: NOW, type: 'tool_call', event_type: 'tool', tool_name: tool,
    tokens_input: 1, tokens_output: 1, tokens_total: 2, duration_ms: 10,
  });
}

beforeEach(() => { setSystemTime(new Date(NOW)); clearToolStatsCache(); });
afterEach(() => {
  setSystemTime();
  clearToolStatsCache();
  for (const db of dbs) { try { db.close(); } catch {} }
  for (const p of paths) { for (const s of ['', '-wal', '-shm']) { try { unlinkSync(p + s); } catch {} } }
  dbs = [];
  paths = [];
});

describe('getAllTimeToolStats', () => {
  it('30초 안에는 다시 세지 않고, 지나면 새로 센다', () => {
    const db = open();
    call(db, 'r1', 'Read');
    expect(getAllTimeToolStats(db.instance, 10)[0].call_count).toBe(1);
    call(db, 'r2', 'Read');
    setSystemTime(new Date(NOW + 29_999));
    expect(getAllTimeToolStats(db.instance, 10)[0].call_count).toBe(1);
    setSystemTime(new Date(NOW + 30_000));
    expect(getAllTimeToolStats(db.instance, 10)[0].call_count).toBe(2);
  });

  it('작은 limit 으로 먼저 불러도 다음 호출이 잘리지 않고, 다른 DB 의 값을 주지 않는다', () => {
    const db = open();
    call(db, 'r1', 'Read');
    call(db, 'b1', 'Bash');
    expect(getAllTimeToolStats(db.instance, 1)).toHaveLength(1);
    expect(getAllTimeToolStats(db.instance, 10)).toHaveLength(2);
    expect(getAllTimeToolStats(open().instance, 10)).toEqual([]);
  });
});
