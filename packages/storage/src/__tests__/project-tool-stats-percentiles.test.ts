/**
 * getProjectToolStats — 실행 시간 중앙값·P95 (ux-clarity 점검 M-7)
 *
 * 운영에서 Bash 한 번이 21분 걸린 기록이 평균을 끌어올려 '평균 응답' 이 대부분의 실행과 동떨어졌다.
 * 중앙값(p50)·P95 를 같이 내고, 시간이 0(기록 없음)인 행은 백분위에서 뺀다.
 */

import { describe, it, expect, beforeEach, afterEach, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, closeDatabase, createSession, createRequest, getProjectToolStats } from '../index';

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰면 상대 정리가 이쪽 DB 를 지운다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-tool-pct-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');

describe('getProjectToolStats — p50/p95', () => {
  let db: SpyglassDatabase;
  const now = Date.now();

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    createSession(db.instance, { id: 's1', project_name: 'p', started_at: now - 3_600_000 });
    const durations = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1_260_000]; // 마지막은 21분 이상치
    durations.forEach((d, i) => {
      createRequest(db.instance, {
        id: `b${i}`, session_id: 's1', timestamp: now - 60_000 + i, type: 'tool_call',
        tool_name: 'Bash', tool_detail: 'ls', event_type: 'tool', duration_ms: d, tokens_total: 1,
      });
    });
    // 시간 기록이 없는 행(0)은 백분위에서 빠진다.
    createRequest(db.instance, {
      id: 'b-zero', session_id: 's1', timestamp: now - 30_000, type: 'tool_call',
      tool_name: 'Bash', tool_detail: 'ls', event_type: 'tool', duration_ms: 0, tokens_total: 1,
    });
    createRequest(db.instance, {
      id: 'r1', session_id: 's1', timestamp: now - 20_000, type: 'tool_call',
      tool_name: 'Read', tool_detail: 'x', event_type: 'tool', duration_ms: 0, tokens_total: 1,
    });
  });

  afterEach(() => {
    closeDatabase();
    for (const s of ['', '-wal', '-shm']) { try { require('fs').unlinkSync(TEST_DB_PATH + s); } catch { /* ignore */ } }
  });

  it('이상치에 끌려가지 않는 중앙값과 P95 를 낸다(최근접 순위)', () => {
    const bash = getProjectToolStats(db.instance, 'p').find((r) => r.tool_name === 'Bash')!;
    expect(bash.avg_duration_ms).toBeGreaterThan(100_000); // 평균은 이상치에 끌려간다
    expect(bash.p50_duration_ms).toBe(500);
    expect(bash.p95_duration_ms).toBe(1_260_000);
  });

  it('시간 기록이 하나도 없는 도구는 0 이다', () => {
    const read = getProjectToolStats(db.instance, 'p').find((r) => r.tool_name === 'Read')!;
    expect(read.p50_duration_ms).toBe(0);
    expect(read.p95_duration_ms).toBe(0);
  });
});

// 임시 폴더 정리 — 파일 끝에 두어 다른 정리(DB 닫기) 뒤에 돈다.
afterAll(() => { rmSync(TEST_DIR, { recursive: true, force: true }); });
