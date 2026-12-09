/**
 * 수집 공백 — 서버가 꺼져 있던 구간을 기록하고, 다시 켜진 뒤 화면이 "수집 공백 HH:MM~HH:MM" 을 보이게 한다 (ux-clarity B3).
 *
 * 배경: 서버가 꺼져 있으면 훅 이벤트·프록시 요청은 받을 곳이 없어 버려진다(재전송 없음). 다시 켜졌을 때
 *   사용자는 그 구간이 비었다는 것을 알 길이 없었다. 재전송은 범위 밖이고, 여기서는 구간을 보이기만 한다.
 *
 * 방법:
 *  - 서버가 떠 있는 동안 HEARTBEAT_MS(5분) 마다 metadata `server.last_alive_at` 에 지금 시각을 적는다.
 *    예전엔 30초마다 DB 에 썼다(점검 B3). 비정상 종료면 마지막 기록이 최대 HEARTBEAT_MS 만큼 이르다.
 *  - 정상 종료(stop·업데이트·앱 종료 — stopServer)는 `server.clean_stop_at` 표시를 남긴다. 다음 부팅에서 이 표시가
 *    있으면 꺼져 있던 구간을 공백으로 세지 않는다 — 일부러 꺼 둔 것이라 "되살릴 수 없습니다" 경고는 오경보였다(점검 B3).
 *    표시는 부팅 때 지워, 그 뒤 비정상 종료(크래시·강제 종료)만 공백으로 남는다.
 *  - 부팅할 때 직전 기록과 부팅 시각 사이가 MIN_GAP_MS 이상이면 그 구간을 `server.collection_gaps` 에 남긴다.
 *    MIN_GAP_MS 는 하트비트보다 길게 둔다 — 크래시 직후 곧바로 켠 것을 공백으로 잘못 세지 않게.
 *  - 화면에는 끝난 지 SHOW_WINDOW_MS 안의 가장 최근 공백 하나만 준다(오래된 공백은 알려도 할 일이 없다).
 *
 * 맥 잠자기: 프로세스가 멈춰 하트비트도 멈추지만 부팅이 아니므로 공백으로 남기지 않는다(그동안 Claude Code 도 멈춤).
 *
 * 의존성: @spyglass/storage getMetadata/setMetadata(metadata 표, 마이그레이션 013).
 * 호출자: runtime/lifecycle.ts(start/stop), routes/status.ts(GET /api/status 의 gap).
 */

import type { Database } from 'bun:sqlite';
import { getMetadata, logVerbose, setMetadata } from '@spyglass/storage';

export const HEARTBEAT_MS = 5 * 60_000;
/** 이보다 짧게 꺼졌다 켜진 것은 공백으로 보지 않는다. 하트비트 간격 + 1분(마지막 기록이 그만큼 이를 수 있다). */
export const MIN_GAP_MS = HEARTBEAT_MS + 60_000;
/** 공백이 끝난(서버가 다시 켜진) 뒤 이 시간 동안만 화면에 보인다. */
export const SHOW_WINDOW_MS = 24 * 60 * 60 * 1000;
/** 남겨 두는 공백 수(오래된 것부터 버린다). */
const MAX_GAPS = 10;

const KEY_LAST_ALIVE = 'server.last_alive_at';
const KEY_GAPS = 'server.collection_gaps';
/** 정상 종료 표시(unix ms). 다음 부팅에서 읽고 지운다. */
const KEY_CLEAN_STOP = 'server.clean_stop_at';

/** 서버가 꺼져 있던 구간(unix ms). from = 마지막으로 살아 있던 시각, to = 다시 켜진 시각. */
export interface CollectionGap {
  from: number;
  to: number;
}

/** 지금 시각을 "살아 있음" 으로 적는다. */
export function markAlive(db: Database, now: number): void {
  setMetadata(db, KEY_LAST_ALIVE, String(now));
}

/** 저장된 공백 목록. 값이 깨졌으면 빈 목록. */
export function readGaps(db: Database): CollectionGap[] {
  const raw = getMetadata(db, KEY_GAPS);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (g): g is CollectionGap =>
        !!g && typeof g === 'object' && Number.isFinite((g as CollectionGap).from) && Number.isFinite((g as CollectionGap).to),
    );
  } catch {
    return [];
  }
}

/**
 * 부팅 때 한 번 — 직전 "살아 있음" 기록과 부팅 시각을 비교해 공백이면 남기고, 지금을 살아 있음으로 적는다.
 * 처음 켜는 서버(기록 없음)·짧은 재시작·시계가 거꾸로 간 경우는 공백을 남기지 않는다.
 *
 * @returns 이번 부팅에서 남긴 공백, 없으면 null.
 */
export function recordBootGap(db: Database, bootAt: number): CollectionGap | null {
  const last = Number(getMetadata(db, KEY_LAST_ALIVE));
  // 정상 종료 표시가 마지막 살아 있음 기록 이후면 일부러 꺼 둔 구간 — 공백이 아니다. 표시는 한 번 쓰고 지운다.
  const cleanStop = Number(getMetadata(db, KEY_CLEAN_STOP));
  const stoppedCleanly = Number.isFinite(cleanStop) && cleanStop > 0 && cleanStop >= last;
  if (getMetadata(db, KEY_CLEAN_STOP)) setMetadata(db, KEY_CLEAN_STOP, '');
  let gap: CollectionGap | null = null;
  if (!stoppedCleanly && Number.isFinite(last) && last > 0 && bootAt - last >= MIN_GAP_MS) {
    gap = { from: last, to: bootAt };
    setMetadata(db, KEY_GAPS, JSON.stringify([...readGaps(db), gap].slice(-MAX_GAPS)));
  }
  markAlive(db, bootAt);
  return gap;
}

/** 화면에 보일 공백 — 끝난 지 SHOW_WINDOW_MS 안의 가장 최근 것 하나. 없으면 null. */
export function recentCollectionGap(db: Database, now: number): CollectionGap | null {
  const recent = readGaps(db)
    .filter((g) => g.to <= now && now - g.to < SHOW_WINDOW_MS)
    .sort((a, b) => b.to - a.to);
  return recent[0] ?? null;
}

let timer: ReturnType<typeof setInterval> | null = null;

/** 부팅 기록 + 하트비트 시작. 실패해도 서버 기동은 막지 않는다. */
export function startCollectionGapTracker(db: Database, now: () => number = Date.now): void {
  stopCollectionGapTimer();
  try {
    const gap = recordBootGap(db, now());
    if (gap) {
      logVerbose(`[Server] collection gap recorded: ${new Date(gap.from).toISOString()} ~ ${new Date(gap.to).toISOString()}`);
    }
  } catch (err) {
    console.warn('[Server] collection gap check skipped:', err);
  }
  timer = setInterval(() => {
    try {
      markAlive(db, now());
    } catch {
      // DB 가 잠깐 바쁘면 다음 주기에 적는다 — 공백 시작이 그만큼 이르게 잡힐 뿐이다.
    }
  }, HEARTBEAT_MS);
  timer.unref?.();
}

/** 하트비트 중지 + 정상 종료 표시(DB 를 닫기 전에 부른다). 다음 부팅은 이 구간을 공백으로 세지 않는다. */
export function stopCollectionGapTracker(db: Database | null, now: () => number = Date.now): void {
  stopCollectionGapTimer();
  if (!db) return;
  try {
    const at = now();
    markAlive(db, at);
    setMetadata(db, KEY_CLEAN_STOP, String(at));
  } catch (err) {
    console.warn('[Server] last alive time not saved:', err);
  }
}

function stopCollectionGapTimer(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
