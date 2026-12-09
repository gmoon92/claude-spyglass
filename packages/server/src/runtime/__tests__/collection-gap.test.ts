/**
 * collection-gap — 서버가 꺼져 있던 구간 기록·조회 규칙 (ux-clarity B3).
 *
 * 단정:
 *  - 처음 켜는 서버(직전 기록 없음)는 공백을 남기지 않는다.
 *  - 1분 미만 재시작은 공백이 아니고, 1분 이상이면 [마지막 살아 있던 시각, 부팅 시각] 을 남긴다.
 *  - 시계가 거꾸로 간 경우(부팅 시각이 기록보다 이름)는 공백이 아니다.
 *  - 화면용 조회는 끝난 지 24시간 안의 가장 최근 공백 하나만 준다.
 *  - 정상 종료는 종료 시각을 적어, 다음 부팅의 공백이 종료 시각부터 잡힌다.
 *  - 저장값이 깨져 있어도 던지지 않고 빈 목록으로 본다. 남기는 공백은 최근 10개까지.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, getMetadata, setMetadata } from '@spyglass/storage';

import {
  MIN_GAP_MS,
  SHOW_WINDOW_MS,
  markAlive,
  readGaps,
  recentCollectionGap,
  recordBootGap,
  startCollectionGapTracker,
  stopCollectionGapTracker,
  HEARTBEAT_MS,
} from '../collection-gap';

/** 타이머만 멈춘다(정상 종료 표시 없이 — 비정상 종료 흉내). */
const stopCollectionGapTimerForTest = (): void => { stopCollectionGapTracker(null); };

let db: SpyglassDatabase;
let path: string;
const T0 = Date.UTC(2026, 11, 9, 9, 0, 0);

beforeEach(() => {
  path = join(tmpdir(), `spyglass-gap-${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`);
  db = new SpyglassDatabase({ dbPath: path, autoInit: true });
});
afterEach(() => {
  stopCollectionGapTracker(null);
  db.close();
  for (const f of [path, `${path}-wal`, `${path}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

describe('recordBootGap', () => {
  it('직전 기록이 없으면(첫 실행) 공백을 남기지 않고 지금을 살아 있음으로 적는다', () => {
    expect(recordBootGap(db.instance, T0)).toBeNull();
    expect(readGaps(db.instance)).toEqual([]);
    expect(getMetadata(db.instance, 'server.last_alive_at')).toBe(String(T0));
  });

  it('최소 공백(MIN_GAP_MS) 미만 재시작은 공백이 아니다', () => {
    markAlive(db.instance, T0);
    expect(recordBootGap(db.instance, T0 + MIN_GAP_MS - 1)).toBeNull();
    expect(readGaps(db.instance)).toEqual([]);
  });

  it('최소 공백 이상 꺼져 있었으면 [마지막 살아 있던 시각, 부팅 시각] 을 남긴다', () => {
    markAlive(db.instance, T0);
    const boot = T0 + 2 * 60 * 60 * 1000;
    expect(recordBootGap(db.instance, boot)).toEqual({ from: T0, to: boot });
    expect(readGaps(db.instance)).toEqual([{ from: T0, to: boot }]);
    expect(getMetadata(db.instance, 'server.last_alive_at')).toBe(String(boot));
  });

  it('시계가 거꾸로 갔으면 공백이 아니다', () => {
    markAlive(db.instance, T0);
    expect(recordBootGap(db.instance, T0 - 10 * 60 * 1000)).toBeNull();
  });

  it('공백은 최근 10개까지만 남긴다', () => {
    let t = T0;
    for (let i = 0; i < 12; i++) {
      markAlive(db.instance, t);
      t += 2 * MIN_GAP_MS;
      recordBootGap(db.instance, t);
    }
    const gaps = readGaps(db.instance);
    expect(gaps).toHaveLength(10);
    expect(gaps[9]?.to).toBe(t);
  });

  it('저장값이 깨져 있어도 던지지 않는다', () => {
    setMetadata(db.instance, 'server.collection_gaps', '{not json');
    expect(readGaps(db.instance)).toEqual([]);
    markAlive(db.instance, T0);
    expect(recordBootGap(db.instance, T0 + 5 * MIN_GAP_MS)).toEqual({ from: T0, to: T0 + 5 * MIN_GAP_MS });
  });
});

describe('recentCollectionGap', () => {
  it('끝난 지 24시간 안의 가장 최근 공백 하나만 준다', () => {
    markAlive(db.instance, T0);
    recordBootGap(db.instance, T0 + 10 * MIN_GAP_MS);
    markAlive(db.instance, T0 + 20 * MIN_GAP_MS);
    recordBootGap(db.instance, T0 + 30 * MIN_GAP_MS);
    expect(recentCollectionGap(db.instance, T0 + 31 * MIN_GAP_MS)).toEqual({
      from: T0 + 20 * MIN_GAP_MS,
      to: T0 + 30 * MIN_GAP_MS,
    });
  });

  it('24시간이 지난 공백은 주지 않는다', () => {
    markAlive(db.instance, T0);
    recordBootGap(db.instance, T0 + 10 * MIN_GAP_MS);
    expect(recentCollectionGap(db.instance, T0 + 10 * MIN_GAP_MS + SHOW_WINDOW_MS)).toBeNull();
  });

  it('공백이 없으면 null', () => {
    expect(recentCollectionGap(db.instance, T0)).toBeNull();
  });
});

describe('start/stop 트래커', () => {
  // 점검 B3: 일부러 stop 하거나 업데이트·앱 종료로 꺼 둔 구간까지 "수집 공백·되살릴 수 없습니다" 로 24시간 경고했다.
  //   → 정상 종료는 표시를 남겨 다음 부팅에서 공백으로 세지 않는다. 비정상 종료(표시 없음)만 공백이다.
  it('정상 종료 뒤 다시 켜면 오래 꺼져 있었어도 공백이 아니다', () => {
    startCollectionGapTracker(db.instance, () => T0);
    stopCollectionGapTracker(db.instance, () => T0 + 5 * MIN_GAP_MS);
    startCollectionGapTracker(db.instance, () => T0 + 600 * MIN_GAP_MS);
    expect(recentCollectionGap(db.instance, T0 + 601 * MIN_GAP_MS)).toBeNull();
  });

  it('정상 종료 표시는 부팅 때 지워져, 그 뒤 비정상 종료는 공백으로 남는다', () => {
    startCollectionGapTracker(db.instance, () => T0);
    stopCollectionGapTracker(db.instance, () => T0 + MIN_GAP_MS);
    startCollectionGapTracker(db.instance, () => T0 + 2 * MIN_GAP_MS);
    // 여기서 stop 없이 프로세스가 죽었다고 본다(하트비트 마지막 기록 = 부팅 시각).
    stopCollectionGapTimerForTest();
    startCollectionGapTracker(db.instance, () => T0 + 40 * MIN_GAP_MS);
    expect(recentCollectionGap(db.instance, T0 + 41 * MIN_GAP_MS)).toEqual({
      from: T0 + 2 * MIN_GAP_MS,
      to: T0 + 40 * MIN_GAP_MS,
    });
  });

  // 점검 B3: 30초마다 DB 에 썼다. 하트비트를 5분으로 늘리고, 그 사이 비정상 종료 뒤 곧바로 켠 것을
  //   공백으로 잘못 세지 않도록 최소 공백을 하트비트보다 길게 둔다.
  it('하트비트는 5분 이상, 최소 공백은 하트비트보다 길다', () => {
    expect(HEARTBEAT_MS).toBeGreaterThanOrEqual(5 * 60_000);
    expect(MIN_GAP_MS).toBeGreaterThan(HEARTBEAT_MS);
  });
});
