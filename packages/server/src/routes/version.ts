/**
 * 버전 + 업데이트 라우트 — /api/version, /api/update.
 *
 * 변경 이유: 엔드포인트 경로·응답 포맷·업데이트 절차 변경 시 한 곳만 수정.
 *
 * @see .claude/docs/plans/auto-update-migration-hardening/adr.md
 *   ADR-004: /api/update 응답 contract 확장 (migrationsApplied)
 *   ADR-005: /api/version 응답 확장 (dbUserVersion, latestMigrationFile)
 *   ADR-006: 마이그레이션 lag 감지 (migrationLag 옵셔널 필드)
 *   ADR-007: shallow clone 부팅 감지 (isShallowRepository)
 */

import type { Database } from 'bun:sqlite';
import { jsonResponse, type RouteHandler } from './_shared';
import { getVersionCache, isCheckInFlight, refreshAfterUpdate, requestCheck, USER_RECHECK_GAP_MS, type VersionCheckStatus } from '../version-checker';
import {
  detectMigrationLag,
  getActiveProxySessions,
  getLastMigrationRun,
  getLatestMigrationFile,
  type MigrationRunResult,
} from '@spyglass/storage';
import { resolveUpdateChannel, sourceRoot } from '../runtime/install-layout';

// =============================================================================
// 부팅 시점 1회 산출 — shallow clone 여부 캐시 (ADR-007)
// =============================================================================
//
// `git rev-parse --is-shallow-repository`는 빠르지만 매 요청마다 spawn하는 것은
// 낭비다. 모듈 로드 시점에 1회 실행해 캐시한다. `/api/update` 후 git pull 결과
// 변동 가능성이 있어 refreshShallowFlag()로 재산출 가능.

let isShallowCache: boolean = false;
let isShallowResolved = false;

function refreshShallowFlag(): void {
  // git 판만 의미가 있다. brew 서비스의 cwd 는 HOMEBREW_PREFIX(Homebrew 자체 저장소)라 cwd 로 보면 엉뚱한 저장소를 본다.
  if (resolveUpdateChannel() !== 'git') {
    isShallowCache = false;
    isShallowResolved = true;
    return;
  }
  try {
    const proc = Bun.spawnSync(['git', 'rev-parse', '--is-shallow-repository'], {
      cwd: sourceRoot(),
    });
    if (proc.exitCode !== 0) {
      isShallowCache = false;
    } else {
      const out = proc.stdout.toString().trim();
      isShallowCache = out === 'true';
    }
  } catch {
    isShallowCache = false;
  }
  isShallowResolved = true;
}

function isShallowRepository(): boolean {
  if (!isShallowResolved) refreshShallowFlag();
  return isShallowCache;
}

// 채널 판별은 runtime/install-layout 한 곳 — 호출처 호환을 위해 다시 내보낸다.
export { resolveUpdateChannel } from '../runtime/install-layout';

// =============================================================================
// /api/version 응답 contract — TypeScript 타입 SSoT (ADR-004, ADR-005, ADR-007)
// =============================================================================

export interface VersionResponseData {
  /** 디스크에 설치된 버전(package.json). git pull 직후에는 runningVersion 보다 앞설 수 있다. */
  currentVersion: string;
  /** A1: 이 서버 프로세스가 실제로 돌리고 있는 버전(기동 시점 고정). */
  runningVersion: string;
  /** A1: 설치 버전 ≠ 실행 중 버전 — 서버를 다시 시작해야 새 버전이 적용된다. */
  restartRequired: boolean;
  /** A1: 최신 태그 확인 상태 — 'failed' 면 화면이 "최신" 을 단정하지 않는다. */
  checkStatus: VersionCheckStatus;
  /** A1: 마지막으로 확인에 성공한 시각(unix ms). 한 번도 성공하지 못했으면 null. */
  lastCheckedAt: number | null;
  /**
   * 최신 태그 조회가 진행 중 — 이 응답의 latestTag·checkStatus 는 조회 전 값이다. 화면은 잠시 뒤 한 번 더 받는다.
   * `?recheck=1`(화면을 열 때) 요청이 조회를 시작했거나 이미 진행 중이면 true. 최소 간격 5분 안이면 false.
   */
  checking: boolean;
  latestTag: string | null;
  updateAvailable: boolean;
  /** ADR-005: PRAGMA user_version 현재값 — 폴링 검증용 (옵셔널 — 호환성 보존). */
  dbUserVersion?: number;
  /** ADR-005: `_migrations` 최신 row의 filename (없으면 null). */
  latestMigrationFile?: string | null;
  /** ADR-007: shallow clone 환경 감지 — true면 dashboard warning 노출. */
  isShallowRepository?: boolean;
  /**
   * 배포 채널 표지 — `SPYGLASS_UPDATE_CHANNEL` env 값을 그대로 echo.
   *   - 'git'      : git clone 기반 dev 환경. 기본값. web 의 git pull 기반 update 배지 활성.
   *   - 'brew'     : Homebrew Formula 설치. `brew upgrade spyglass` 가 canonical. 배지 hide.
   *   - 'packaged' : Electron DMG. 자체 auto-updater 가 처리. 배지 hide.
   *
   * web 클라이언트는 'git' 이외의 채널에서 자체 update 배지/모달을 숨긴다.
   */
  updateChannel?: 'git' | 'brew' | 'packaged';
  /** ADR-006: 마이그레이션 lag 감지 — 비정상 부팅으로 user_version < 최신 파일일 때. */
  migrationLag?: {
    current: number;
    latestFile: string | null;
  };
}

// =============================================================================
// /api/update 응답 contract — TypeScript 타입 SSoT (ADR-004)
// =============================================================================

export interface UpdateResponseData {
  currentVersion: string;
  latestTag: string | null;
  updateAvailable: boolean;
  restarting: boolean;
  /**
   * ADR-004: 본 update 호출이 트리거한 재기동 후 적용된 마이그레이션 결과.
   *
   * 주의 — 본 응답은 재기동 *전* 시점에 작성된다. update 호출 시점에는 신규 마이그레이션이
   * 아직 적용되지 않았으므로 `from === to && files.length === 0`로 노출된다. 클라이언트는
   * 재기동 직후 `/api/version` 폴링으로 `dbUserVersion`·`latestMigrationFile`을 회수해
   * 실제 적용 결과를 확인해야 한다.
   *
   * (재기동된 새 프로세스의 부팅 마이그레이션 결과는 본 응답에 포함될 수 없다 — 응답 송신
   * 후 재기동되므로 측정 불가.)
   */
  migrationsApplied?: MigrationRunResult;
}

// =============================================================================
// GET /api/version
// =============================================================================

function handleGetVersion(db: Database, url: URL): Response {
  // 재확인 요청 — 기다리지 않고 지금 값을 돌려준다(라우터가 동기). 화면은 checking 이 풀릴 때까지 다시 받는다.
  //   recheck=1  : 화면을 열 때. 최소 간격 5분(requestCheck 기본).
  //   recheck=now: 사용자가 설정 화면 [다시 확인] 을 눌렀을 때. 최소 간격 30초(USER_RECHECK_GAP_MS).
  const recheck = url.searchParams.get('recheck');
  if (recheck === '1') void requestCheck();
  else if (recheck === 'now') void requestCheck(USER_RECHECK_GAP_MS);
  const cache = getVersionCache();

  // 안전한 기본값 — 어느 데이터 조회 실패해도 응답 자체는 깨지지 않도록.
  let dbUserVersion = 0;
  let latestMigrationFile: string | null = null;
  let migrationLag: { current: number; latestFile: string | null } | undefined;

  try {
    const lag = detectMigrationLag(db);
    dbUserVersion = lag.current;
    latestMigrationFile = getLatestMigrationFile(db);

    // current < latest 면 미적용 상태 — 클라이언트에 안내
    if (lag.current < lag.latest) {
      migrationLag = {
        current: lag.current,
        latestFile: lag.latestFile,
      };
    }
  } catch (err) {
    console.warn('[VersionRoute] Failed to read migration state:', err);
  }

  const data: VersionResponseData = {
    currentVersion: cache.currentVersion,
    runningVersion: cache.runningVersion,
    restartRequired: cache.restartRequired,
    checkStatus: cache.checkStatus,
    lastCheckedAt: cache.lastCheckedAt,
    checking: isCheckInFlight(),
    latestTag: cache.latestTag,
    updateAvailable: cache.updateAvailable,
    dbUserVersion,
    latestMigrationFile,
    isShallowRepository: isShallowRepository(),
    updateChannel: resolveUpdateChannel(),
  };
  if (migrationLag) {
    data.migrationLag = migrationLag;
  }

  return jsonResponse({
    success: true,
    data,
  });
}

// =============================================================================
// POST /api/update
// =============================================================================

/** 활성 세션이 있어도 업데이트한다는 확인 — 화면이 세션 수를 보여 준 뒤 이 값을 붙여 다시 부른다. */
const CONFIRM_ACTIVE_SESSIONS_PARAM = 'confirm-active-sessions';

/**
 * 프록시를 쓰는 활성 Claude 세션이 있으면 업데이트 전에 확인을 받는다(B4).
 *   업데이트는 서버를 다시 시작하므로 그동안 그 세션들의 API 호출이 실패한다. 확인 없이 부르면 409 + 세션 수,
 *   `?confirm-active-sessions=1` 이면 통과. 판정 규칙은 storage getActiveProxySessions(데스크톱 종료 확인과 같다).
 * @returns 막아야 하면 409 응답, 아니면 null.
 */
export function activeSessionsGate(db: Database, url: URL): Response | null {
  if (url.searchParams.get(CONFIRM_ACTIVE_SESSIONS_PARAM) === '1') return null;
  const { sessions, windowSeconds } = getActiveProxySessions(db, Date.now());
  if (sessions.length === 0) return null;
  return jsonResponse(
    { success: false, error: 'active_proxy_sessions', data: { count: sessions.length, window_seconds: windowSeconds } },
    409,
  );
}

function handlePostUpdate(db: Database, url: URL): Response {
  // git pull 업데이트는 git 판만. brew 는 `brew upgrade`, 데스크톱 앱은 앱이 스스로 업데이트한다.
  //   예전엔 채널을 보지 않고 cwd 에서 git pull 했다 — brew 서비스 cwd(HOMEBREW_PREFIX)는 Homebrew 자체 git 저장소다.
  const channel = resolveUpdateChannel();
  if (channel !== 'git') {
    return jsonResponse({ success: false, error: 'not_git_channel', data: { updateChannel: channel } }, 409);
  }
  const gate = activeSessionsGate(db, url);
  if (gate) return gate;
  // 저장소 루트는 서버 코드 위치 기준(install-layout) — 서버를 어느 폴더에서 띄웠든 같다.
  const cwd = sourceRoot();

  // 1. 로컬 변경 여부 확인
  const statusProc = Bun.spawnSync(['git', 'status', '--porcelain'], { cwd });
  if (statusProc.exitCode !== 0) {
    return jsonResponse(
      { success: false, error: 'git_status_failed' },
      500
    );
  }
  const hasLocalChanges = statusProc.stdout.toString().trim().length > 0;
  if (hasLocalChanges) {
    return jsonResponse(
      { success: false, error: 'local_changes' },
      409
    );
  }

  // 2. git pull --ff-only
  const pullProc = Bun.spawnSync(['git', 'pull', '--ff-only'], { cwd });
  if (pullProc.exitCode !== 0) {
    const err = pullProc.stderr.toString().trim() || pullProc.stdout.toString().trim();
    return jsonResponse(
      { success: false, error: 'pull_failed', data: err },
      500
    );
  }

  // git fetch가 unshallow를 자동 처리했을 수도 있으니 캐시 재산출.
  refreshShallowFlag();

  // 3. `bun install` 무조건 실행.
  //    이전 구현은 매니페스트 diff 로 조건부 install 했지만, fail-skip 분기 (afterSha rev-parse
  //    실패 / nested workspace / 작성자가 lockfile 미커밋 등) 가 더 큰 비용 (자식 부팅이
  //    `Cannot find module` 으로 즉사) 을 초래해 분기 자체를 제거. warm cache 시 install 비용은
  //    ~2-5s 로, 업데이트 빈도 대비 무시 가능. 실패 시 self-restart 차단해 옛 코드로 서비스 유지.
  const installProc = Bun.spawnSync(['bun', 'install'], { cwd });
  if (installProc.exitCode !== 0) {
    const err = installProc.stderr.toString().trim() || installProc.stdout.toString().trim();
    console.error('[VersionRoute] bun install failed after git pull:', err);
    return jsonResponse(
      {
        success: false,
        error: 'install_failed',
        data: err,
      },
      500
    );
  }

  // 4. 캐시 갱신 — package.json을 다시 읽어 currentVersion 업데이트
  refreshAfterUpdate();
  const cache = getVersionCache();

  // ADR-004: 본 응답 시점에는 신규 마이그레이션이 아직 적용되지 않았다 (재기동 후 적용됨).
  // 본 프로세스에서 부팅 시 적용된 마이그레이션 결과를 노출 — `from === to && files.length === 0`이면
  // 본 부팅에서는 적용된 게 없음. 진짜 신규 적용 결과는 클라이언트가 재기동 직후 /api/version 폴링으로 회수.
  const migrationsApplied = getLastMigrationRun();

  // 5. 응답 전송 후 비동기 자기 자신 재시작 — `bun run dev` 를
  //    detached child로 띄우면 commandRestart가 부모를 SIGTERM으로 종료시키고
  //    새 서버가 같은 PORT를 잡는다. 클라이언트는 polling으로 부활 감지.
  scheduleSelfRestart(cwd);

  const data: UpdateResponseData = {
    currentVersion: cache.currentVersion,
    latestTag: cache.latestTag,
    updateAvailable: cache.updateAvailable,
    restarting: true,
    migrationsApplied,
  };
  return jsonResponse({
    success: true,
    data,
  });
}

/**
 * git pull 성공 후 자기 자신을 백그라운드로 restart 한다.
 *  - 1.2s 지연: HTTP 응답이 클라이언트에 도달할 시간을 보장.
 *  - Bun.spawn detached + stdio ignore: 부모가 죽어도 자식이 살아남도록.
 *  - 자식은 `bun run dev` 를 실행 → ensure-deps(선언 deps 누락 시 bun install) · daily-cleanup 후
 *    index.ts restart → daemon.commandRestart 가 기존 PID(=현재 우리)를 SIGTERM 으로 종료 후
 *    같은 포트로 새 서버를 띄운다. Ladybug·web 빌드 보강은 startServer() 내재화(boot-prereqs)가 담당.
 *
 *  entry 직접 호출 아님 — `bun run dev` 경유의 핵심 이유는 **install** 이다: ensure-deps(bun install)는
 *  import-time 제약상 startServer() 안에서 보장할 수 없어(lifecycle 이 @spyglass/* 를 import) 셸 prelude 를
 *  반드시 거쳐야 한다. version.ts step 2 의 무조건 bun install 과 합쳐 install 이중 안전망. graceful
 *  shutdown 으로 재기동되므로 수 초의 추가 비용은 허용 — 여러 버전 건너뛴 업그레이드/신규 설치자의
 *  "부팅조차 실패" 를 막는 게 우선이다.
 */
function scheduleSelfRestart(cwd: string): void {
  setTimeout(() => {
    try {
      Bun.spawn(
        ['bun', 'run', 'dev'],
        {
          cwd,
          stdout: 'ignore',
          stderr: 'ignore',
          stdin: 'ignore',
        },
      );
      console.log('[VersionRoute] Self-restart scheduled (detached child spawned).');
    } catch (err) {
      console.error('[VersionRoute] Failed to spawn self-restart:', err);
    }
  }, 1200);
}

// =============================================================================
// 라우터
// =============================================================================

export const versionRouter: RouteHandler = (
  _req: Request,
  db: Database,
  url: URL,
  path: string,
  method: string,
): Response | null => {
  if (path === '/api/version' && method === 'GET') {
    return handleGetVersion(db, url);
  }
  if (path === '/api/update' && method === 'POST') {
    return handlePostUpdate(db, url);
  }
  return null;
};
