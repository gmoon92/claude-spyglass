/**
 * routes/settings.ts — `/api/settings/*` 라우터
 *
 * 책임 (Single Responsibility):
 *   웹 대시보드 *설정 패널* 의 7개 엔드포인트를 한 곳에서 처리.
 *   사용자가 터미널 없이 클릭으로 진단 + Hook 자동 병합 + Graph DB 관리 + Proxy 안내 + 로그
 *   조회까지 끝낼 수 있도록 한다.
 *
 * 의존성:
 *   - settings/version-probe   (bun/claude/git/curl/jq 버전 조회)
 *   - settings/hook-detect     (현재 ~/.claude/settings.json 의 spyglass hook 등록 상태)
 *   - settings/claude-hooks    (Hook 자동 병합 — 백업/병합/atomic write)
 *   - @spyglass/storage-graph  (그래프 회로·동기화 상태)
 *   - node:fs (graph 캐시 디렉토리 크기, 로그 디렉토리 스캔)
 *
 * 호출 흐름:
 *   apiRouter → settingsRouter(req, db) → path 매칭 → 핸들러 → jsonResponse
 *
 * 엔드포인트 표:
 *   GET  /api/settings/diag                  — 전체 진단 (binary versions + hooks + graph + ports)
 *   GET  /api/settings/hooks/preview?profile — 미리보기 (diff + merged 결과, 파일 미수정)
 *   POST /api/settings/hooks/apply           — 백업 + 병합 + atomic write (fingerprint 가 다르거나 settings.json 이 깨졌으면 409)
 *   GET  /api/settings/hooks/undo            — 설정 화면 [되돌리기] 지점(최근 설치 백업, 지금 파일과 다를 때만)
 *   GET  /api/settings/proxy/snippet?shell   — claude() 조건부 프록시 함수 스니펫
 *   GET  /api/settings/proxy/preview?shell   — 프록시 설치 미리보기(바뀌는 줄·지문, 파일 미수정)
 *   GET  /api/settings/proxy/undo?shell      — 설정 화면 [프록시 설치 되돌리기] 지점
 *   GET  /api/settings/logs                  — ~/.spyglass/logs/ 디렉토리 스캔
 *   GET  /api/settings/storage               — 저장 공간(항목별 크기·하루 증가·마지막 자동 정리, 4.17 F30) + cleanup_job(진행 중 정리)
 *   GET  /api/settings/storage/cleanup       — 오래된 기록 정리 미리보기(7·30·90일 한 번에·백업 가능 여부·자동 정리 값·작업 상태, 5.1 B1)
 *   POST /api/settings/storage/cleanup       — 정리 시작 { days, cutoff, confirm_no_backup } → 202 { job }. 단계는 job.step(1 백업·2 지우기·3 공간)
 *                                              400 bad_days · 409 busy | stale_preview | backup_unavailable
 *   POST /api/settings/storage/cleanup/reclaim — 3단계(공간 되찾기)만 다시 → 202 { job } · 409 busy
 *   GET  /api/settings/storage/cleanup/job   — 작업 상태만 { job } (진행 중 1.5초마다 읽는 가벼운 길 — 크기·CAS 통계를 재지 않는다)
 *   GET  /api/settings/retention             — 보관 기간 { days, summaryDays } (F12). diag 는 버전 확인 등으로 무거워
 *                                              날짜 필터·세션 목록처럼 모든 화면이 읽는 값은 이 가벼운 경로로 준다
 *   POST /api/settings/graph-db/restart      — 관계 그래프 [다시 시작]: 회로 닫기 + 동기화 워커 재시작(cursor 유지)
 *
 * 정책 (사용자 명시):
 *   - graph DB 데이터는 RDB retention 과 동일 cutoff 로만 정리되며, 폴더 자체를 자동/수동
 *     삭제하는 API/UI 는 본 모듈에 존재하지 않는다 (이전 `/graph/reset-cache` 엔드포인트는
 *     제거됨).
 *
 * 디자인 결정:
 *   - 모든 응답은 `{success, data}` 표준 (jsonResponse SSoT 재사용).
 *   - 실패는 throw 하지 않고 `{success:false, error}` 4xx/5xx 응답 — UI 가 토스트로 안내.
 *
 * 비범위:
 *   - 서버 자체 재시작 / 포트 동적 변경 — 본 PR 범위 밖 (보안/UX 검토 필요). 명령어 복사만.
 */

import type { Database } from 'bun:sqlite';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { getLatestMigrationFile, getRetentionDays, getSummaryRetentionDays, type CasStats } from '@spyglass/storage';
import { jsonResponse } from './_shared';
import { invalidateStatusCache } from './status';
import { probeAllVersions, probeSqlite3, type VersionProbeResult } from '../settings/version-probe';
import { detectHookStatus } from '../settings/hook-detect';
import {
  detectLadybugInstall,
  installLadybug,
  installLadybugStreaming,
  type InstallStrategy,
  type InstallEvent,
} from '../settings/graph-db-installer';
import {
  previewHookApply,
  applyHookProfile,
  restoreFromBackup,
  SettingsChangedError,
  SettingsUnreadableError,
  type HookProfileKind,
} from '../settings/claude-hooks';
import { describeHookChanges, findUndoPoint, isSettingsUnreadable, settingsFingerprint } from '../settings/hook-install';
import {
  installProxyHook,
  previewProxyInstall,
  proxyUndoPoint,
  ProfileChangedError,
  restoreProxyHook,
  checkProxyInstalled,
  type ShellSelector,
  buildProxySnippet,
} from '../settings/proxy-installer';
import {
  getCircuitBreaker,
  getSyncWorkerStatus,
  restartGraphSyncWorker,
  getGraphDir,
  getServerConfigPath,
  getLadybugClientStatus,
  type LadybugClientStatus,
} from '@spyglass/storage-graph';
import { PORT, DB_PATH } from '../runtime/config';
import { dirSizeBytes } from '../runtime/dir-size';
import { cachedCasStats, collectStorageUsage } from '../runtime/storage-usage';
import { currentCleanupJob, getCleanupPreview, startCleanup, startReclaim } from '../runtime/manual-cleanup';

// =============================================================================
// 모듈 스코프 캐시 — /api/settings/diag 응답 (방안 A, dashboard.ts 패턴 복제)
// =============================================================================
//
// 배경 (분석 보고서 2026-05-26):
//   /api/settings/diag 는 5개 탭(diag/hooks/graph/sqlite/server)에서 동일 호출되며 한 번의
//   호출 비용이 외부 binary spawn × 5 + Hook 파일 IO + Graph 디렉토리 재귀 stat + Ladybug
//   탐지로 누적 ~100-300ms. 캐시 없음 → 매 탭 클릭마다 비용 반복.
//
// 정책:
//   - TTL 30초 — 사용자가 설정 페이지 안에서 탭을 왔다갔다 하는 일반 시나리오에서 ~1회 fetch
//   - 캐시 키 없음 — diag 는 사용자/쿼리 의존 없는 *전역 시스템 상태* 라 단일 슬롯
//   - mutation 직후 즉시 무효화 — invalidateDiagCacheNow() 호출 (debounce 없음)
//
// dashboard.ts 와 달리 hook 폭풍에 노출되지 않으므로(설정 페이지 명시적 액션에 한정)
// debounce 패턴 없이 단순 invalidateNow 만 제공.

const DIAG_CACHE_TTL = 30_000;

let _diagCache: { data: unknown; ts: number } | null = null;

/**
 * /api/settings/diag 응답 캐시 무효화 — 즉시.
 *
 * 호출자: mutation 핸들러 (hooks apply/restore, graph-db install, proxy install/
 *   restore). 다음 GET /api/settings/diag·/api/status 요청이 fresh 데이터를 받도록 보장.
 */
function invalidateDiagCacheNow(): void {
  _diagCache = null;
  // 상태 API(설정 한 장·대시보드 한 줄)도 같은 순간 낡는다 — 비우지 않으면 고친 직후 10초 동안 고치기 전 상태가 보인다.
  invalidateStatusCache();
}

// =============================================================================
// 라우터 본체
// =============================================================================

export async function settingsRouter(
  req: Request,
  db: Database,
): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  if (!path.startsWith('/api/settings/')) return null;

  try {
    if (path === '/api/settings/diag' && method === 'GET') {
      return await handleDiag(db);
    }
    if (path === '/api/settings/hooks/preview' && method === 'GET') {
      return await handleHooksPreview(url);
    }
    if (path === '/api/settings/hooks/apply' && method === 'POST') {
      return await handleHooksApply(req);
    }
    if (path === '/api/settings/hooks/restore' && method === 'POST') {
      return await handleHooksRestore(req);
    }
    if (path === '/api/settings/hooks/undo' && method === 'GET') {
      return jsonResponse({ success: true, data: { undo: await findUndoPoint() } });
    }
    if (path === '/api/settings/graph-db/status' && method === 'GET') {
      return await handleGraphDbStatus();
    }
    if (path === '/api/settings/graph-db/install' && method === 'POST') {
      return await handleGraphDbInstall(req);
    }
    if (path === '/api/settings/graph-db/restart' && method === 'POST') {
      return handleGraphDbRestart();
    }
    if (path === '/api/settings/sqlite/info' && method === 'GET') {
      return jsonResponse({ success: true, data: await collectSqliteInfo(db) });
    }
    if (path === '/api/settings/retention' && method === 'GET') {
      return jsonResponse({ success: true, data: retentionInfo() });
    }
    if (path === '/api/settings/storage' && method === 'GET') {
      // 저장 공간 줄(4.17 F30) — 항목별 크기·압축 절약·디스크 여유·하루 증가·마지막 자동 정리.
      // cleanup_job: 창을 닫아도 저장 공간 줄이 "정리 중 n/3 단계" 를 보이게(5.1 B1, 시안 확정본).
      return jsonResponse({ success: true, data: { ...(await collectStorageUsage(db)), cleanup_job: currentCleanupJob() } });
    }
    if (path === '/api/settings/storage/cleanup' && method === 'GET') {
      return jsonResponse({ success: true, data: await getCleanupPreview(db) });
    }
    if (path === '/api/settings/storage/cleanup' && method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as { days?: unknown; cutoff?: unknown; confirm_no_backup?: unknown };
      const r = startCleanup(db, { days: body.days, cutoff: body.cutoff, confirmNoBackup: body.confirm_no_backup });
      return r.ok ? jsonResponse({ success: true, data: { job: r.job } }, 202) : jsonResponse({ success: false, error: r.error }, r.status);
    }
    if (path === '/api/settings/storage/cleanup/job' && method === 'GET') {
      return jsonResponse({ success: true, data: { job: currentCleanupJob() } });
    }
    if (path === '/api/settings/storage/cleanup/reclaim' && method === 'POST') {
      const r = startReclaim(db);
      return r.ok ? jsonResponse({ success: true, data: { job: r.job } }, 202) : jsonResponse({ success: false, error: r.error }, r.status);
    }
    if (path === '/api/settings/proxy/snippet' && method === 'GET') {
      return handleProxySnippet(url);
    }
    if (path === '/api/settings/proxy/status' && method === 'GET') {
      return await handleProxyStatus(url);
    }
    if (path === '/api/settings/proxy/install' && method === 'POST') {
      return await handleProxyInstall(req);
    }
    if (path === '/api/settings/proxy/restore' && method === 'POST') {
      return await handleProxyRestore(req);
    }
    if (path === '/api/settings/proxy/preview' && method === 'GET') {
      return await handleProxyPreview(url);
    }
    if (path === '/api/settings/proxy/undo' && method === 'GET') {
      const shell = parseShellSelector(url.searchParams.get('shell') ?? undefined);
      return jsonResponse({ success: true, data: { undo: await proxyUndoPoint(shell) } });
    }
    if (path === '/api/settings/logs' && method === 'GET') {
      return await handleLogs();
    }
    return jsonResponse({ success: false, error: `Unknown settings endpoint: ${method} ${path}` }, 404);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[settings-route] ${method} ${path} failed:`, err);
    return jsonResponse({ success: false, error: msg }, 500);
  }
}

// =============================================================================
// /api/settings/diag — 전체 진단
// =============================================================================

/**
 * 진단 카드 한 번에 — 외부 도구 버전 + hook 등록 + graph 상태 + 서버 메타 정보.
 *
 *   - 각 컴포넌트의 실패는 *부분 실패 허용* — 다른 컴포넌트 결과는 정상 반환.
 *   - 응답 셰이프는 settings-view.js 의 진단 카드 렌더 입력과 1:1 대응.
 */
async function handleDiag(db: Database): Promise<Response> {
  // 캐시 hit — TTL 안이면 즉시 반환 (방안 A).
  //   5개 탭이 같은 응답을 공유하므로 한 사용자 세션의 탭 순회 비용을 1회로 압축.
  const now = Date.now();
  if (_diagCache && now - _diagCache.ts < DIAG_CACHE_TTL) {
    return jsonResponse({ success: true, data: _diagCache.data });
  }

  // probeAllVersions / detectHookStatus / detectLadybugInstall / checkProxyInstalled 병렬.
  // proxy 는 사용자 shell 자동 감지 ('auto') — 진단 카드 통합 상태 배지로 노출.
  const [versions, hooks, ladybug, proxy] = await Promise.all([
    probeAllVersions(),
    detectHookStatus(),
    detectLadybugInstall().catch((err) => ({
      method: 'none' as const,
      installed: false,
      version: null,
      bunAvailable: false,
      brewAvailable: false,
      npmAvailable: false,
      error: err instanceof Error ? err.message : String(err),
    })),
    checkProxyInstalled('auto').catch((err) => ({
      shell: 'zsh' as const,
      profilePath: '',
      profileExisted: false,
      installed: false,
      corrupted: false,
      hasMarkerOpen: false,
      hasMarkerClose: false,
      error: err instanceof Error ? err.message : String(err),
    })),
  ]);

  // graph 상태 — storage-graph 의 기존 헬퍼 재사용 (/api/graph/status 와 동일 데이터).
  //   그래프는 항상 켜진 상태로 고정(v4.3.x) — mode/source 개념 제거. 안전망(circuit/sync)
  //   상태만 노출하며, `configFile` 은 향후 영속 설정이 저장될 파일 경로.
  let graph: {
    configFile: string;
    circuit: { state: string; consecutiveFailures: number; fallbackRate: number };
    sync: ReturnType<typeof getSyncWorkerStatus>;
    /** 그래프 DB 클라이언트 — failed 면 회로·동기화가 정상이어도 읽지 못한다(설정 그래프 줄 "멈춤", P2). */
    client: LadybugClientStatus;
    cacheDir: string;
    cacheSizeBytes: number | null;
  };
  try {
    const breaker = getCircuitBreaker();
    const cacheDir = getGraphDir();
    graph = {
      configFile: getServerConfigPath(),
      circuit: {
        state: breaker.getState(),
        consecutiveFailures: breaker.getConsecutiveFailures(),
        fallbackRate: Number(breaker.getFallbackRate().toFixed(3)),
      },
      sync: getSyncWorkerStatus(),
      client: getLadybugClientStatus(),
      cacheDir,
      cacheSizeBytes: await dirSizeBytes(cacheDir).catch(() => null),
    };
  } catch (err) {
    // graph 미초기화 환경에서도 진단 자체는 응답.
    graph = {
      configFile: getServerConfigPath(),
      circuit: { state: 'unknown', consecutiveFailures: 0, fallbackRate: 0 },
      sync: { running: false, cursor: null, lastErrorMessage: String(err) } as unknown as ReturnType<
        typeof getSyncWorkerStatus
      >,
      client: getLadybugClientStatus(),
      cacheDir: join(homedir(), '.spyglass', 'graph'),
      cacheSizeBytes: null,
    };
  }

  // 서버 메타.
  const server = {
    port: PORT,
    pid: process.pid,
    uptimeSec: Math.floor(process.uptime()),
    bunVersion: typeof Bun !== 'undefined' && Bun.version ? Bun.version : null,
    spyglassHome: join(homedir(), '.spyglass'),
    logsDir: join(homedir(), '.spyglass', 'logs'),
    cwd: process.cwd(),
  };

  // SQLite 진단 — DB 파일 + 마이그레이션 메타. Bun 내장 SQLite 라 별도 binary 진단 불필요.
  //   - dbPath          : ~/.spyglass/spyglass.db
  //   - dbSizeBytes     : 파일 크기
  //   - migration.version / filename : `_migrations` 최신 row
  const sqlite = await collectSqliteInfo(db);

  // 보관 기간 — Storage 패널 요약 카드가 "보관 기간 N일" 로 노출 (RDB·그래프 공통 cutoff SSoT).
  const retention = retentionInfo();

  const data = { versions, hooks, graph, server, ladybug, proxy, sqlite, retention };
  _diagCache = { data, ts: now };
  return jsonResponse({ success: true, data });
}

/**
 * 보관 기간(F12) — 원본 기록 days(기본 30일)와 요약 summaryDays(기본 365일, 시간별 요약 표). 둘 다 설정값이지
 * 화면이 바꾸는 사용자 설정이 아니다(E3). diag 응답 retention 과 /api/settings/retention 이 같은 값을 준다.
 */
function retentionInfo(): { days: number; summaryDays: number } {
  return { days: getRetentionDays(), summaryDays: getSummaryRetentionDays() };
}

/**
 * SQLite DB 메타 정보 수집 — `/api/settings/diag` 및 `/api/settings/sqlite/info` SSoT.
 *
 *   - dbPath        : 환경변수 또는 기본 ~/.spyglass/spyglass.db
 *   - dbSizeBytes   : 파일 stat. 실패 시 null.
 *   - migration     : `_migrations` 최신 row → { version, filename }
 *   - cliVersion    : 외부 `sqlite3` CLI 의 VersionProbeResult (방안 B, 2026-05-26 분리).
 *                     SQLite 탭이 diag 응답을 추가로 fetch 하지 않고도 CLI 상태를 표시할 수
 *                     있도록 본 응답에 포함. diag 응답의 versions 에서는 제거됨.
 *
 * 실패는 부분 폴백 — 한 필드만 null 로 두고 나머지 정상 반환.
 */
async function collectSqliteInfo(db: Database): Promise<{
  dbPath: string;
  dbSizeBytes: number | null;
  migration: { version: number | null; filename: string | null };
  cliVersion: VersionProbeResult;
  cas: CasStats;
}> {
  // config.DB_PATH 가 env 별칭(SPYGLASS_*/SPGLASS_*)+기본값을 일원화한 SSoT —
  // 직접 process.env 를 읽으면 구철자 설정 시 실제 열린 DB 와 경로가 어긋난다.
  const dbPath = DB_PATH;

  // dbSize stat 과 sqlite3 CLI 프로브는 서로 독립이므로 Promise.all 로 fan-out — 직렬 대기 회피.
  const [dbStatResult, cliVersion] = await Promise.all([
    import('node:fs/promises')
      .then((m) => m.stat(dbPath))
      .then((st) => ({ ok: true as const, size: st.size }))
      .catch(() => ({ ok: false as const })),
    probeSqlite3(),
  ]);
  const dbSizeBytes = dbStatResult.ok ? dbStatResult.size : null;

  let migration: { version: number | null; filename: string | null } = { version: null, filename: null };
  try {
    const fn = getLatestMigrationFile(db);
    if (fn) {
      const match = /^(\d+)/.exec(fn);
      migration = { filename: fn, version: match ? parseInt(match[1], 10) : null };
    }
  } catch (err) {
    console.warn('[settings-route] getLatestMigrationFile failed:', err);
  }

  // CAS 실현 절감(artifacts + proxy_request_chunks 집계) — 저장소 패널 dedup 카드용. 집계 실패는 0 폴백.
  let cas: CasStats;
  try {
    cas = cachedCasStats(db); // 집계가 느려(약 2초) 10분 메모 — 저장 공간 줄과 같은 값
  } catch (err) {
    console.warn('[settings-route] getCasStats failed:', err);
    cas = { artifactCount: 0, chunkRefCount: 0, casRowCount: 0, logicalBytes: 0, uniqueBytes: 0, storedBytes: 0, savedBytes: 0, savedPct: 0 };
  }

  return { dbPath, dbSizeBytes, migration, cliVersion, cas };
}

// =============================================================================
// /api/settings/hooks/preview — 적용 X, diff 만 반환
// =============================================================================

async function handleHooksPreview(url: URL): Promise<Response> {
  const profile = parseProfile(url.searchParams.get('profile'));
  if (!profile) {
    return jsonResponse(
      { success: false, error: 'profile query must be "full"' },
      400,
    );
  }
  // 지문을 먼저 읽는다 — 미리보기를 만드는 사이 파일이 바뀌면 적용 때 지문이 달라 409 가 난다(안전한 쪽).
  const fingerprint = await settingsFingerprint();
  const { diff, merged, current } = await previewHookApply(profile);
  const changes = describeHookChanges(current, merged);
  const unreadable = await isSettingsUnreadable();
  return jsonResponse({
    success: true,
    data: {
      profile,
      diff,
      // 이벤트별 바뀌는 줄(E2 미리보기). foreignRemoved 는 다른 도구가 단 훅 — 설치하면 지워진다.
      changes,
      // 바꿀 것이 없음 — env.SPYGLASS_DIR 도 그대로이고 모든 이벤트가 unchanged.
      noop: !unreadable && diff.spyglassDir === 'unchanged' && changes.every((c) => c.kind === 'unchanged'),
      // settings.json 이 깨져 있어 설치할 수 없다 — apply 는 409(settings-unreadable). 사용자가 직접 고친다.
      unreadable,
      // apply 에 그대로 돌려준다 — 그 사이 파일이 바뀌면 적용하지 않는다.
      fingerprint,
      // UI 가 사용자에게 보여줄 수 있는 *압축된* before/after — 전체 JSON 은 너무 길어 hooks/env 만.
      before: { env: current.env ?? null, hooks: current.hooks ?? null },
      after: { env: merged.env ?? null, hooks: merged.hooks ?? null },
    },
  });
}

// =============================================================================
// /api/settings/hooks/apply — 백업 + 병합 + atomic write
// =============================================================================

async function handleHooksApply(req: Request): Promise<Response> {
  let body: { profile?: string; fingerprint?: unknown } = {};
  try {
    body = (await req.json()) as { profile?: string; fingerprint?: unknown };
  } catch {
    return jsonResponse({ success: false, error: 'invalid JSON body' }, 400);
  }
  const profile = parseProfile(body.profile ?? null);
  if (!profile) {
    return jsonResponse(
      { success: false, error: 'profile field must be "full"' },
      400,
    );
  }
  if (body.fingerprint !== undefined && typeof body.fingerprint !== 'string') {
    return jsonResponse({ success: false, error: 'fingerprint must be a string' }, 400);
  }
  let result;
  try {
    result = await applyHookProfile(profile, undefined, { expectFingerprint: body.fingerprint });
  } catch (err) {
    // 미리보기 뒤 파일이 바뀜 — 쓰지 않았다. 화면은 미리보기를 다시 받는다.
    if (err instanceof SettingsChangedError) {
      return jsonResponse({ success: false, error: err.message, data: { reason: 'settings-changed' } }, 409);
    }
    // settings.json 이 깨져 있다 — 쓰지 않았다. 화면은 직접 고치라고 안내한다(doctor 와 같은 기준).
    if (err instanceof SettingsUnreadableError) {
      return jsonResponse({ success: false, error: err.message, data: { reason: 'settings-unreadable' } }, 409);
    }
    throw err;
  }
  // diag 캐시 무효화 — hooks 상태가 변경되었으므로 다음 GET /api/settings/diag 가 fresh 조회.
  invalidateDiagCacheNow();
  // PR 2 — Claude Code 재시작 안내를 응답에 명시 (UI 가 sticky banner 로 노출).
  //   사용자가 *이미 실행 중인* Claude Code 세션은 새 hook 을 자동으로 로드하지 않음.
  //   완전 종료 + 재시작이 필요한 사실이 그 동안 UI 에서 누락됐던 가장 큰 friction.
  return jsonResponse({
    success: true,
    data: {
      ...result,
      nextAction: 'restart-claude-code',
      nextActionHint:
        'Exit Claude Code completely and start a new session — the running session uses the previously loaded settings.json.',
    },
  });
}

// =============================================================================
// /api/settings/hooks/restore — 백업본으로부터 원복 (Undo)
// =============================================================================

/**
 * 사용자 보호: hooks/apply 직후 사용자가 "이전 설정으로 복구" 버튼을 누를 때 호출.
 *
 *   요청: { backupPath: string }  ← apply 응답의 data.backupPath 그대로 다시 전송.
 *
 *   백엔드는 backupPath 가 settings.json 옆의 spyglass 백업(`settings.json.spyglass-bak-…`)인지 *반드시* 검증
 *   (claude-hooks.ts::restoreFromBackup 내부) — 임의 경로의 파일을 settings.json 으로
 *   복사하는 path traversal 차단.
 *
 *   원복 자체도 안전을 위해 "현재 상태" 를 `settings.json.spyglass-bak-<ts>-pre-restore` 로 한 번 더
 *   백업한 뒤 진행 (Undo 의 Undo).
 */
async function handleHooksRestore(req: Request): Promise<Response> {
  let body: { backupPath?: string } = {};
  try {
    body = (await req.json()) as { backupPath?: string };
  } catch {
    return jsonResponse({ success: false, error: 'invalid JSON body' }, 400);
  }
  if (typeof body.backupPath !== 'string' || body.backupPath.length === 0) {
    return jsonResponse(
      { success: false, error: 'backupPath is required and must be a non-empty string' },
      400,
    );
  }
  try {
    const result = await restoreFromBackup(body.backupPath);
    // diag 캐시 무효화 — hooks 상태가 복원되었으므로 다음 GET 이 fresh 조회.
    invalidateDiagCacheNow();
    return jsonResponse({ success: true, data: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse({ success: false, error: msg }, 400);
  }
}

// =============================================================================
// /api/settings/graph-db/* — Ladybug 의존성 자동 설치 (migration-plan §D)
// =============================================================================

/**
 * GET /api/settings/graph-db/status — 현재 시스템의 Ladybug 설치 상태.
 *
 * 응답: { success, data: { method, installed, version, path?, brewAvailable, npmAvailable } }
 *
 * 설정 페이지의 "Ladybug 의존성" 카드가 진단 시 호출. 회로 OPEN 여부와 무관 —
 * 설치 자체는 그래프 DB 의 상태와 별개로 평가.
 */
async function handleGraphDbStatus(): Promise<Response> {
  const status = await detectLadybugInstall();
  return jsonResponse({ success: true, data: status });
}

/**
 * POST /api/settings/graph-db/restart — 설정 한 장의 관계 그래프 [다시 시작].
 *
 * 회로가 열려 1시간 쿨다운 중이거나 동기화 워커가 서 있을 때 서버를 다시 띄우지 않고 그래프만 다시 시작한다.
 * cursor 는 그대로라 밀린 기록부터 이어서 반영한다(restartGraphSyncWorker). 기록·설정 파일은 건드리지 않는다.
 *
 * 응답: { success, data: { running, circuitState } } — 화면이 결과 한 줄(다시 돌기 시작했는지)을 판정한다.
 */
function handleGraphDbRestart(): Response {
  const s = restartGraphSyncWorker();
  invalidateDiagCacheNow();
  return jsonResponse({ success: true, data: { running: s.running, circuitState: s.circuitState } });
}

/**
 * POST /api/settings/graph-db/install — 자동 설치 실행.
 *
 * Body: { strategy?: 'brew' | 'npm' | 'auto' }
 *   - 'auto' (기본): brew 가능 시 brew, 아니면 npm.
 *
 * 응답 모드:
 *   1) Accept: text/event-stream → SSE 스트리밍 (라인 단위 stdout/stderr + 종료 시 요약)
 *      각 메시지는 `data: ${JSON.stringify(InstallEvent)}\n\n`. 15s 마다 `: ping` heartbeat.
 *      클라이언트 abort 시 child process 종료.
 *   2) 그 외 (legacy/JSON) → 설치 종료까지 대기 후 `{ success, data: InstallResult }`.
 *
 * 설치 자체는 최대 180s. 완료 후 sticky alert "Claude Code 재시작 필요" 안내.
 */
async function handleGraphDbInstall(req: Request): Promise<Response> {
  let body: { strategy?: InstallStrategy } = {};
  try {
    if (req.headers.get('content-type')?.includes('application/json')) {
      body = await req.json();
    }
  } catch {
    return jsonResponse({ success: false, error: 'Invalid JSON body' }, 400);
  }
  const strategy = body.strategy ?? 'auto';
  const wantsSSE = (req.headers.get('accept') ?? '').includes('text/event-stream');

  if (!wantsSSE) {
    // 비-스트리밍 호환 경로 — 기존 응답 포맷 유지.
    const result = await installLadybug(strategy);
    invalidateDiagCacheNow();
    return jsonResponse({ success: result.status !== 'failed', data: result });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const enqueue = (chunk: string) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(chunk)); }
        catch { closed = true; }
      };
      const emit = (event: InstallEvent) => {
        enqueue(`data: ${JSON.stringify(event)}\n\n`);
      };

      // 긴 다운로드 침묵 구간 대비 — 15s heartbeat (proxy/keepalive 차단 방지).
      const heartbeat = setInterval(() => enqueue(`: ping\n\n`), 15_000);

      // 클라이언트 abort (페이지 이탈/새로고침) 감지.
      let aborted = false;
      const onAbort = () => {
        aborted = true;
        // 설치 자체는 installLadybugStreaming 내부의 spawn timeout 까지 진행될 수 있지만
        // 응답 스트림은 즉시 닫음. SSE close 가 spawn 까지 즉시 죽이지는 않으므로
        // 사용자가 다시 시도해도 brew/npm 이 중복 락에 막힐 수는 있음 (드물어 수용).
        closed = true;
        clearInterval(heartbeat);
        try { controller.close(); } catch { /* ignore */ }
      };
      req.signal.addEventListener('abort', onAbort, { once: true });

      installLadybugStreaming(strategy, emit)
        .catch((err) => {
          if (aborted) return;
          emit({
            type: 'done',
            result: {
              status: 'failed',
              method: 'none',
              version: null,
              log: err instanceof Error ? err.message : String(err),
              restartRequired: false,
              error: 'unexpected-exception',
            },
          });
        })
        .finally(() => {
          clearInterval(heartbeat);
          req.signal.removeEventListener('abort', onAbort);
          invalidateDiagCacheNow();
          if (!closed) {
            closed = true;
            try { controller.close(); } catch { /* ignore */ }
          }
        });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no', // nginx/proxy buffering 비활성화 힌트
    },
  });
}

// =============================================================================
// /api/settings/proxy/snippet — 조건부 claude() 함수
// =============================================================================

/**
 * 사용자 셸 종류별로 조건부 프록시 함수 스니펫을 생성.
 *
 *   - spyglass 가 LISTEN 상태일 때만 ANTHROPIC_BASE_URL 을 주입 — 서버가 죽으면 자동으로
 *     원래 Anthropic API 로 폴백.
 *   - PORT 는 서버 자신의 환경(`PORT`) 을 그대로 주입 — 사용자가 SPYGLASS_PORT 를 바꿔
 *     실행했으면 그 값이 반영됨.
 */
function handleProxySnippet(url: URL): Response {
  const shell = (url.searchParams.get('shell') ?? 'zsh').toLowerCase();
  const port = PORT;
  // 스니펫 문법 SSoT 는 proxy-installer.buildProxySnippet — 여기서 다시 쓰지 않는다(중복 제거).
  const snippet = buildProxySnippet(shell === 'fish' ? 'fish' : 'zsh', port);
  return jsonResponse({
    success: true,
    data: { shell, port, snippet },
  });
}

// =============================================================================
// /api/settings/proxy/install — 셸 프로필에 마커 블록 자동 주입 (PR 2)
// =============================================================================

/**
 * 진정한 원클릭 자동화의 핵심 — 사용자가 `[프록시 자동 등록]` 한 번 누르면 백엔드가
 * `~/.zshrc` 등 셸 프로필에 spyglass 마커 블록을 idempotent 하게 추가/교체.
 *
 *   body: { shell?: 'auto'|'zsh'|'bash'|'fish' }
 *     - 'auto' (기본): proxy-installer 의 detectShellProfile 로 자동 탐지.
 *
 *   응답: { installedTo, shell, backupPath, action, nextAction }
 *     - installedTo: 실제 수정된 파일 경로 (UI 가 사용자에게 명시 노출).
 *     - backupPath : 백업 파일 절대 경로 — UI 의 [Undo] 버튼이 그대로 전달.
 *     - action     : 'replaced' (기존 마커 교체) | 'appended' (새로 추가).
 *     - nextAction : 사용자에게 보여줄 다음 행동 안내 (예: "source ~/.zshrc 또는 새 터미널").
 *
 *   마커가 한쪽만 손상된 비정상 셸 프로필이면 *400* + 에러 메시지 — 사용자에게 수동 정정 안내.
 */
/**
 * GET /api/settings/proxy/status?shell=auto|zsh|bash|fish
 *
 *   *읽기 전용* — 셸 프로필을 수정하지 않고 *현재 설치 상태* 만 진단.
 *   진단 카드의 통합 상태 배지가 호출하여 ✓ 설치됨 / ⚠ 미설치 / ✕ 손상 표시.
 */
async function handleProxyStatus(url: URL): Promise<Response> {
  const shell = parseShellSelector(url.searchParams.get('shell') ?? undefined);
  const result = await checkProxyInstalled(shell);
  return jsonResponse({ success: true, data: result });
}

async function handleProxyInstall(req: Request): Promise<Response> {
  let body: { shell?: string; fingerprint?: unknown } = {};
  try {
    body = (await req.json().catch(() => ({}))) as { shell?: string; fingerprint?: unknown };
  } catch {
    // 빈 body 허용 — shell 자동 탐지로 진행.
  }
  const shell = parseShellSelector(body.shell);
  if (body.fingerprint !== undefined && typeof body.fingerprint !== 'string') {
    return jsonResponse({ success: false, error: 'fingerprint must be a string' }, 400);
  }
  try {
    const result = await installProxyHook({ shell, port: PORT, expectFingerprint: body.fingerprint });
    // diag 캐시 무효화 — proxy.installed / profilePath 가 변경.
    invalidateDiagCacheNow();
    return jsonResponse({ success: true, data: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // 미리보기 뒤 셸 프로필이 바뀜 — 쓰지 않았다. 화면은 미리보기를 다시 받는다(훅 설치와 같은 409).
    if (err instanceof ProfileChangedError) {
      return jsonResponse({ success: false, error: msg, data: { reason: 'settings-changed' } }, 409);
    }
    return jsonResponse({ success: false, error: msg }, 400);
  }
}

// =============================================================================
// /api/settings/proxy/preview — 설치 미리보기(파일 미수정)
// =============================================================================

/** 바뀌는 줄·예전 함수 잔존·바꿀 것 없음·지문. 마커가 깨져 설치할 수 없으면 설치와 같은 400. */
async function handleProxyPreview(url: URL): Promise<Response> {
  const shell = parseShellSelector(url.searchParams.get('shell') ?? undefined);
  try {
    return jsonResponse({ success: true, data: await previewProxyInstall({ shell, port: PORT }) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse({ success: false, error: msg }, 400);
  }
}

// =============================================================================
// /api/settings/proxy/restore — 백업 복원 또는 마커 블록 제거 (PR 2)
// =============================================================================

/**
 * 두 가지 모드:
 *   - body.backupPath 있음: 해당 백업 파일 전체를 셸 프로필에 복원 (사용자 셸 코드 포함).
 *   - body.backupPath 없음: 마커 블록만 제거 (다른 사용자 코드는 보존).
 *
 *   path traversal 가드는 proxy-installer.ts::restoreProxyHook 가 책임 (backup prefix 검증).
 */
async function handleProxyRestore(req: Request): Promise<Response> {
  let body: { backupPath?: string; shell?: string } = {};
  try {
    body = (await req.json().catch(() => ({}))) as { backupPath?: string; shell?: string };
  } catch {
    // 빈 body 허용 — uninstall-block 모드.
  }
  const shell = parseShellSelector(body.shell);
  try {
    const result = await restoreProxyHook({ backupPath: body.backupPath, shell });
    // diag 캐시 무효화 — proxy.installed 가 변경.
    invalidateDiagCacheNow();
    return jsonResponse({ success: true, data: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse({ success: false, error: msg }, 400);
  }
}

function parseShellSelector(raw: string | undefined): ShellSelector {
  if (raw === 'zsh' || raw === 'bash' || raw === 'fish' || raw === 'auto') return raw;
  return 'auto';
}

// =============================================================================
// /api/settings/logs — 로그 디렉토리 스캔
// =============================================================================

interface LogFileEntry {
  name: string;
  sizeBytes: number;
  mtimeMs: number;
}

async function handleLogs(): Promise<Response> {
  const dir = join(homedir(), '.spyglass', 'logs');
  let entries: LogFileEntry[] = [];
  try {
    const names = await readdir(dir);
    const stats = await Promise.all(
      names.map(async (name) => {
        try {
          const st = await stat(join(dir, name));
          return st.isFile()
            ? ({ name, sizeBytes: st.size, mtimeMs: st.mtimeMs } as LogFileEntry)
            : null;
        } catch {
          return null;
        }
      }),
    );
    entries = stats.filter((s): s is LogFileEntry => s !== null);
    entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {
    // 디렉토리 없음 — 빈 응답.
  }
  return jsonResponse({ success: true, data: { dir, files: entries } });
}

// =============================================================================
// 헬퍼
// =============================================================================

function parseProfile(raw: string | null): HookProfileKind | null {
  // full 단일 프로필 — minimal 은 제거됨(선택 아님).
  if (raw === 'full') return raw;
  return null;
}

