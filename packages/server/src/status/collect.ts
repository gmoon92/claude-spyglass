/**
 * status/collect.ts — 상태 판정(evaluate.ts)에 넣을 입력을 한 번에 모은다.
 *
 * 책임: 이미 있는 단일 출처를 읽기만 한다. 판정은 하지 않는다.
 *   - 버전      : version-checker 캐시(/api/version 과 같은 값) + 업데이트 판정(update/current.ts) + 배포 채널
 *   - 훅        : settings/hook-detect(등록·프로필·스크립트 실제 존재) + storage 마지막 훅 이벤트 시각
 *   - 프록시    : settings/proxy-installer(셸 프로필 마커) + storage 마지막 프록시 요청·미경유 세션 수
 *   - 디스크    : storage disk-space(임계값 단일 출처) — DB 폴더 기준
 *   - 설정 파일 : types config loader(application.yml 읽기 오류·쓰이지 않는 키)
 *   "최근" 기준은 활성 세션과 같은 LIVE_STALE_THRESHOLD_MS(30분).
 *
 * 의존성: @spyglass/storage, @spyglass/types, ../version-checker, ../settings/*, ../routes/version(resolveUpdateChannel), ../runtime/config
 *
 * 호출 흐름:
 *   routes/status.ts → collectStatusInputs(db) → evaluateStatus
 *   cli/doctor.ts    → collectStatusInputs(db) → evaluateStatus
 */

import type { Database } from 'bun:sqlite';
import { existsSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  LIVE_STALE_THRESHOLD_MS,
  getCollectionSignals,
  getDiskStatus,
  getDiskMinFreeBytes,
  getDiskWarnFreeBytes,
  getCollectorDiagnosticCounts,
  getUsageLimits,
  type CollectorDiagnosticCounts,
} from '@spyglass/storage';
import { configFileError, configFilePath, ignoredConfigKeys } from '@spyglass/types';
import { getVersionCache } from '../version-checker';
import { getCircuitBreaker, getLadybugClientStatus } from '@spyglass/storage-graph';
import { currentUpdate } from '../update/current';
import { detectHookStatus } from '../settings/hook-detect';
import { resolveHookPaths } from '../settings/claude-hooks';
import { checkProxyInstalled } from '../settings/proxy-installer';
import { resolveUpdateChannel } from '../runtime/install-layout';
import { DB_PATH } from '../runtime/config';
import type { StatusInputs } from './evaluate';

/** 상태 판정 입력. 한 부분이 실패해도 나머지로 판정할 수 있게 실패한 부분은 "모름" 쪽 값으로 둔다. */
export async function collectStatusInputs(db: Database, now: number = Date.now()): Promise<StatusInputs> {
  const [hooks, proxy] = await Promise.all([
    detectHookStatus(),
    checkProxyInstalled('auto').catch(() => ({ shell: 'zsh', installed: false, corrupted: false })),
  ]);

  const v = getVersionCache();
  // 새 버전·다시 시작만·마이그레이션 지연·진행·실패는 업데이트 판정 한 곳(update/decide.ts)에서.
  const update = currentUpdate(db, now);

  let signals = { lastEventAt: null as number | null, lastProxyRequestAt: null as number | null, bypassedSessions: 0, windowSeconds: 86400 };
  try {
    signals = getCollectionSignals(db, now);
  } catch { /* DB 오류 — 수신 시각 모름 */ }

  const disk = getDiskStatus(dirname(DB_PATH));
  const cfgPath = configFilePath();

  return {
    now,
    recentMs: LIVE_STALE_THRESHOLD_MS,
    version: {
      runningVersion: v.runningVersion,
      latestTag: v.latestTag,
      checkStatus: v.checkStatus,
      lastCheckedAt: v.lastCheckedAt,
      restartRequired: v.restartRequired,
      updateChannel: resolveUpdateChannel(),
      update: { state: update.state, version: update.version },
    },
    hooks: {
      settingsExists: hooks.exists,
      settingsParsed: hooks.parsed,
      registered: hooks.totalRegistered,
      profileEventCount: hooks.profileEventCount,
      missingProfileEvents: hooks.missingProfileEvents,
      retiredEvents: hooks.retiredEvents,
      missingFiles: hooks.missingScripts,
      lastEventAt: signals.lastEventAt,
      registeredDir: hooks.spyglassDir === null ? null : realDir(hooks.spyglassDir),
      serverDir: realDir(resolveHookPaths().spyglassDir),
    },
    proxy: {
      shell: proxy.shell,
      installed: proxy.installed,
      corrupted: proxy.corrupted,
      lastRequestAt: signals.lastProxyRequestAt,
      bypassedSessions: signals.bypassedSessions,
      windowSeconds: signals.windowSeconds,
    },
    disk: {
      status: disk.status,
      freeBytes: disk.freeBytes,
      warnBytes: getDiskWarnFreeBytes(),
      criticalBytes: getDiskMinFreeBytes(),
    },
    config: {
      path: cfgPath,
      exists: existsSync(cfgPath),
      error: configFileError(cfgPath),
      ignoredKeys: ignoredConfigKeys(cfgPath),
    },
    graph: graphInputs(),
    limits: limitsInputs(db, now),
  };
}

/** 폴더를 실제 경로로 정리한다(심볼릭 링크·끝 슬래시) — brew 의 opt 링크와 Cellar 경로를 같은 폴더로 본다. 없으면 그대로. */
function realDir(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p.replace(/\/+$/, '');
  }
}

/** 관계 그래프 클라이언트·회로 — 연결을 시도하지 않고 지금 상태만 읽는다(CLI 처럼 그래프를 열지 않은 프로세스는 idle). */
function graphInputs(): StatusInputs['graph'] {
  try {
    const c = getLadybugClientStatus();
    return { client: c.state, error: c.error, circuit: getCircuitBreaker().getState() };
  } catch {
    return { client: 'idle', error: null, circuit: 'CLOSED' };
  }
}

/**
 * 수집기 자기 진단 원천 수(4.17 F11). DB 를 읽지 못하면 null — 판정이 "읽지 못함" 으로 드러낸다(빈 값으로 정상처럼 보이지 않게).
 * 상태 항목 입력(collectStatusInputs)과 따로 둔다 — 진단은 overall 에 넣지 않는다(status/diagnostics.ts).
 */
export function collectDiagnosticInputs(db: Database, now: number = Date.now()): CollectorDiagnosticCounts | null {
  try {
    return getCollectorDiagnosticCounts(db, now);
  } catch {
    return null;
  }
}

/**
 * 구독 한도 입력(F04) — 값은 /api/usage/limits 와 같은 getUsageLimits, 429 는 F11 과 같은 getCollectorDiagnosticCounts.
 * 읽지 못하면 관측 없음(no-data)으로 둔다 — "읽지 못함" 은 F11 진단(limit-headers·api-errors unreadable)이 드러낸다.
 */
function limitsInputs(db: Database, now: number): StatusInputs['limits'] {
  let u: ReturnType<typeof getUsageLimits> | null = null;
  try { u = getUsageLimits(db, now); } catch { /* 관측 없음으로 */ }
  let api: CollectorDiagnosticCounts['api'] | null = null;
  try { api = getCollectorDiagnosticCounts(db, now).api; } catch { /* 429 모름 → 0 */ }
  return {
    state: u?.state ?? 'unknown',
    status: u?.status ?? null,
    five_hour: u?.five_hour ?? null,
    seven_day: u?.seven_day ?? null,
    window_state: u?.window_state ?? null,
    refilled_at: u?.refilled_at ?? null,
    observed_at: u?.observed_at ?? null,
    count_429_1h: api?.rateLimited ?? 0,
    last_429_at: api?.lastRateLimitedAt ?? null,
  };
}
