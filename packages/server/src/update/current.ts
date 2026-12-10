/**
 * update/current.ts — 지금 이 서버의 update 묶음: 입력을 모아 decideUpdate 에 넘긴다.
 *
 * 호출: routes/version.ts(GET /api/version data.update, POST /api/update 응답), status/collect.ts(상태 한 줄).
 */
import type { Database } from 'bun:sqlite';
import type { UpdateInfo } from '@spyglass/types';
import { detectMigrationLag, getActiveProxySessions } from '@spyglass/storage';
import { getVersionCache } from '../version-checker';
import { resolveUpdateChannel, type UpdateChannel } from '../runtime/install-layout';
import { decideUpdate, type DecideInputs } from './decide';
import { brewKegVersion } from './install-probe';
import { readUpdateLogTail, readUpdateRun } from './run-state';

/** 디스크에 설치된(다시 시작하면 뜰) 버전 — git: package.json, brew: opt 링크 keg, packaged: 실행 중과 같다(앱이 안다). */
export function installedVersion(channel: UpdateChannel, currentVersion: string, running: string): string {
  if (channel === 'git') return currentVersion;
  if (channel === 'brew') return brewKegVersion() ?? running;
  return running;
}

/** 판정 입력 — DB 를 못 읽으면 세션 0·지연 없음으로. */
export function gatherUpdateInputs(db: Database, now: number = Date.now()): DecideInputs {
  const v = getVersionCache();
  const channel = resolveUpdateChannel();
  let migrationLag = false;
  try {
    const lag = detectMigrationLag(db);
    // 빠진 번호(높은 번호를 먼저 받은 DB)도 지연이다 — current < latest 만으로는 놓친다.
    migrationLag = lag.pending.length > 0;
  } catch { /* 모르면 지연 없음 */ }
  let activeSessions = 0;
  try {
    activeSessions = getActiveProxySessions(db, now).sessions.length;
  } catch { /* 모르면 0 */ }
  // 실행기(셸)는 출력을 기록에 넣지 않고 로그 파일에 쓴다 — 실패 "자세히" 는 그 끝 40줄.
  const run = readUpdateRun();
  if (run?.phase === 'failed' && run.failure && run.failure.log.length === 0) {
    run.failure = { ...run.failure, log: readUpdateLogTail() };
  }
  return {
    channel,
    running: v.runningVersion,
    installed: installedVersion(channel, v.currentVersion, v.runningVersion),
    latestTag: v.latestTag,
    tapVersion: v.tapVersion,
    migrationLag,
    run,
    activeSessions,
    now,
  };
}

export function currentUpdate(db: Database, now: number = Date.now()): UpdateInfo {
  return decideUpdate(gatherUpdateInputs(db, now));
}
