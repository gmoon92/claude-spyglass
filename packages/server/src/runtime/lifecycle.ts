/**
 * 서버 라이프사이클 — start/stop/isRunning + 모듈 내부 server·db 상태.
 *
 * 책임:
 *  - Bun.serve 인스턴스 + DB 연결 + 스케줄러 lifecycle 한 곳에서 관리.
 *  - startServer: 부팅 절차(DB 연결, 진단 로그 정리, 유지보수/버전 체크 스케줄, meta-docs sync).
 *  - stopServer: graceful shutdown 시퀀스
 *      1) 스케줄러 정리 (DB 접근 끊기)
 *      2) SSE 클라이언트에 server_shutdown 이벤트 broadcast + 250ms grace
 *      3) closeAllConnections — SSE 연결 정상 close (EventSource RST 회피)
 *      4) await server.stop() — 새 연결 거부 + in-flight HTTP 응답 자연 종료
 *      5) await awaitInFlight — proxy stream 분석/persist/broadcast IIFE 완료 대기
 *      6) DB close
 *
 * 변경 이유:
 *  - 서버 부팅 절차(DB, 진단 로그, 스케줄, Bun.serve 설정) 변경 시 한 곳.
 *  - graceful shutdown 시퀀스(이벤트→close→serve.stop→IIFE→DB) 변경 시도 한 곳.
 *
 * 의존성:
 *  - runtime/config: SHUTDOWN_TIMEOUT_MS
 *  - runtime/runtime-info: listen 직후 run/server.json 쓰기, 정상 종료 시 지우기
 *  - runtime/in-flight: awaitInFlight (proxy IIFE 추적 완료 대기)
 *  - sse: broadcastUpdate / closeAllConnections (대시보드 종료 알림 + 정리)
 *
 * 호출자:
 *  - daemon.gracefulShutdown (SIGTERM/SIGINT 핸들러)
 *  - server.test (단위 테스트)
 */

import { legacyPortFetch } from './legacy-port';
import { writeRuntimeInfo, removeRuntimeInfo } from './runtime-info';
import { startAppBundleWatch } from './app-bundle-watch';
import {
  SpyglassDatabase, getDatabase, closeDatabase, logVerbose, backfillMetaUsageFailures, ensureInterruptSourceSince, ensureMcpDetailSince,
  migrateSystemRemindersToCas, runVacuumMaintenance, getActiveKey, getRetentionCutoffTs,
} from '@spyglass/storage';
import {
  startGraphSyncWorker,
  pauseGraphSyncWorker,
  stopGraphSyncWorker,
} from '@spyglass/storage-graph';
import { clearDiagLogs, getDiagLogDir, logDiagStatus } from '../diag-log';
import { ensureBootPrerequisites } from './boot-prereqs';
import { PORT, HOST, DB_PATH, SHUTDOWN_TIMEOUT_MS, LEGACY_PORTS, isNonLoopbackHost, servedHostnamesForBind } from './config';
import { registerServedEndpoints } from '@spyglass/types';
import { startMaintenanceSchedule, stopMaintenanceSchedule } from './maintenance';
import { startCollectionGapTracker, stopCollectionGapTracker } from './collection-gap';
import { startUsageSnapshot, stopUsageSnapshot } from './usage-snapshot';
import { startPromptOriginBackfill } from '../hook/prompt-origin-backfill';
import { startToolCallsSync } from './tool-calls-sync';
import { startBashCommandBackfill } from '../hook/bash-command-backfill';
import { startSlashCommandBackfill } from '../hook/slash-command-backfill';
import { warmDocsHealth } from '../routes/docs-health';
import { judgeAgainIfDropped } from '../docs-health/turn-snapshot';
import { setDocsHealthRunner } from '../hit-rate/service';
import { createWorkerRunner, type WorkerRunner } from '../docs-health/worker-runner';
import { getAnswerCache, setAnswerCache, withLastAnswers } from './answer-cache';
import { createReadRunner, getReadRunner, setReadRunner } from './read-runner';
import { startUsageSync } from './usage-sync';
import { startIndexBuild } from './index-build';
import { createGraphStart, setGraphStart, type GraphStart } from './graph-start';
import { startAgainWatch } from '../again/watch';
import { startAlertWatch } from '../alerts/watch';
import { runningTalks } from '../routes/this-computer';
import { withoutClosedTalks } from '../this-computer/closed-talks';
import { readProcesses } from '../this-computer/processes';
import { handleRequest } from './dispatch';
import { installServerStdioMirror } from './stdio-mirror';
import { awaitInFlight, getInFlightCount } from './in-flight';
import { broadcastUpdate, closeAllConnections } from '../sse';
import {
  bootstrapSync as bootstrapMetaDocsSync,
  syncCwdsInBackground,
  stopBackgroundSync,
  discoverKnownCwds,
} from '@spyglass/meta-docs';
import {
  getVersionCache,
  startVersionCheckSchedule,
  stopVersionCheckSchedule,
} from '../version-checker';

/** 서버 인스턴스 */
/** 문서 건강 예열을 카탈로그 동기화가 끝난 뒤 얼마나 미룰지. */
const DOCS_HEALTH_WARM_DELAY_MS = 5_000;
/** 홈 집계를 미리 세기까지 — 부팅의 다른 일과 디스크를 다투지 않게. */
const HOME_WARM_DELAY_MS = 2_000;

let server: ReturnType<typeof Bun.serve> | null = null;
/** 전환 기간 옛 포트(SPYGLASS_LEGACY_PORTS) 수신 서버 — 같은 핸들러. */
let legacyServers: Array<ReturnType<typeof Bun.serve>> = [];
let db: SpyglassDatabase | null = null;
/** 문서 건강 계산 Worker — 서버가 떠 있는 동안 하나. 정지 때 끝낸다. */
let docsHealthRunner: WorkerRunner | null = null;
/** 멈추는 중 — 카탈로그 동기화를 그치면 catalogSynced 가 이행되므로, 덜 끝난 카탈로그로 채우기를 시작하지 않게 본다. */
let stopping = false;
/** 데스크톱 앱이 띄운 서버의 번들 확인 멈춤 함수(app-bundle-watch.ts) — 그 밖의 서버는 null. */
let stopBundleWatch: (() => void) | null = null;
let stopUsageSync: (() => void) | null = null;
let stopAgainWatch: (() => void) | null = null;
let stopIndexBuild: (() => void) | null = null;
let graphStart: GraphStart | null = null;
let stopAlertWatch: (() => void) | null = null;

/**
 * 서버 시작
 */
export function startServer(options: {
  /** 0 이면 OS 가 빈 포트를 고른다(테스트 — 고정 포트는 동시에 도는 다른 테스트 run 과 부딪힌다). 실제 포트는 server.port. */
  port?: number;
  host?: string;
  dbPath?: string;
} = {}): ReturnType<typeof Bun.serve> {
  const port = options.port ?? PORT;
  const host = options.host || HOST;
  const dbPath = options.dbPath || DB_PATH;

  // server-logging pass: stdout/stderr를 ~/.spyglass/logs/server.log에도 미러링.
  //   - 백그라운드 실행 시 crash 사후 추적용. uncaughtException/unhandledRejection도 함께 기록.
  //   - 가장 먼저 install — 이후의 console.log/error가 빠짐없이 파일에 남도록 보장.
  installServerStdioMirror();

  // 이미 실행 중인지 확인
  if (server) {
    // 실제로 떠 있는 서버의 주소 — 모듈 상수(HOST·PORT)는 포트를 지정해 띄운 서버(테스트 등)와 다를 수 있다.
    console.log(`[Server] Already running on ${server.hostname}:${server.port}`);
    return server;
  }

  // 부팅 전제조건(Ladybug·web 빌드) 보강 — 진입점 무관 누락 방지 SSoT.
  //   셸 스크립트(dev/start)를 거치지 않은 진입점(직접 restart/serve, self-restart, Electron, brew)도
  //   여기서 한 번 보강된다. install 은 import-time 제약으로 여기서 다루지 않는다(boot-prereqs.ts 참조).
  ensureBootPrerequisites();

  // 진단 로그 디렉토리 정리 — DIAG ON/OFF 무관, 새 서버 라이프사이클은 깨끗한 상태에서 시작
  const cleared = clearDiagLogs();
  if (cleared > 0) {
    logVerbose(`[Server] Cleared ${cleared} diagnostic log file(s) at ${getDiagLogDir()}`);
  }

  // 데이터베이스 연결
  db = getDatabase({ dbPath });
  stopping = false;
  logVerbose(`[Server] Database connected: ${dbPath}`);

  // 5.1 K12: 중단 출처(프록시가 요청 본문의 중단 결과를 Skill·Agent 행에 잇는다)가 처음 켜진 시각을 남긴다.
  //   그 전 기간의 중단은 셀 수 없어 문서 건강이 0 대신 null 로 내린다. 이미 있으면 그대로 둔다.
  try {
    ensureInterruptSourceSince(db.instance, Date.now());
  } catch (err) {
    console.warn('[Server] interrupt source start skipped:', err);
  }
  // 이 뒤로 적는 MCP 이름표는 비밀 칸에서 고르지 않는다. 그 앞의 줄만 내보낼 때 다시 만든다.
  try {
    ensureMcpDetailSince(db.instance, Date.now());
  } catch (err) {
    console.warn('[Server] mcp detail start skipped:', err);
  }

  // 허브 요약 #1: 과거 Skill/Agent 실패를 stats_meta_usage_hourly 에 1회 반영(metadata 키로 재실행 방지).
  try {
    const n = backfillMetaUsageFailures(db.instance);
    if (n !== null) logVerbose(`[Server] meta usage failures backfilled: ${n}`);
  } catch (err) {
    console.warn('[Server] meta usage failure backfill skipped:', err);
  }

  // Migration 075: 평문 system_reminder 를 CAS 로 1회 이관(metadata 키로 재실행 방지).
  //   이관으로 생긴 빈 페이지는 30초 뒤 VACUUM 1회로 회수한다 — 이 VACUUM 이 auto_vacuum
  //   INCREMENTAL 전환도 겸한다. 기동을 막지 않도록 지연 실행하고, 실패는 다음 일일 정리로 미룬다.
  try {
    const moved = migrateSystemRemindersToCas(db.instance);
    if (moved !== null) {
      console.log(`[Server] system_reminder moved to CAS: ${moved} row(s) — disk space reclaimed in ~30s`);
      const target = db;
      setTimeout(() => {
        if (target !== db) return; // 그 사이 서버가 멈췄거나 다시 떴다
        try {
          const r = runVacuumMaintenance(target.instance, dbPath, true);
          console.log(`[Server] post-migration VACUUM: ${r.action}, reclaimed ${(r.reclaimedBytes / 1048576).toFixed(0)}MB`);
        } catch (err) {
          console.warn('[Server] post-migration VACUUM skipped:', err);
        }
      }, 30_000).unref?.();
    }
  } catch (err) {
    console.warn('[Server] system_reminder CAS migration skipped:', err);
  }

  // Graph projection sync worker — 설치본에서는 아무것도 하지 않는다(storage-graph runtime/enabled.ts).
  //   - 그래프는 첫 화면이 다 찬 뒤에 연다(graph-start.ts). 그동안의 기록은 outbox 에 남아 이어서 들어간다.
  //   - 실패해도 main loop 영향 없음 — try/catch 흡수 + 회로 OPEN.
  graphStart = createGraphStart();
  setGraphStart(graphStart);
  try {
    startGraphSyncWorker(graphStart.ready);
  } catch (e) {
    console.error('[Server] graph sync worker failed to start (continuing without graph):', e);
  }

  // 수집 공백(B3) — 직전 종료와 이번 부팅 사이가 1분 이상이면 공백으로 남기고, 하트비트를 시작한다.
  startCollectionGapTracker(db.instance);
  startUsageSnapshot();

  // Migration 078(DF3): 이전 프롬프트 행의 턴 출처를 배경에서 채운다 — 시작을 막지 않고, 서버가 멈추면 그친다.
  {
    const target = db;
    startPromptOriginBackfill(target.instance, getActiveKey(), () => target === db);
  }

  // Migration 092: 도구 집계용 좁은 사본에 지난 행을 배경에서 채우고(최신부터라 24시간 화면이 먼저 빨라진다), 하루 한 번 원본과 견준다.
  {
    const target = db;
    startToolCallsSync(target.instance, () => target === db);
  }

  // Migration 094: 모델 호출 표를 쓰기 Worker 가 채우고, 새 기록의 표시를 비운다.
  stopUsageSync = startUsageSync(db.instance);
  stopAgainWatch = startAgainWatch(db.instance);
  stopIndexBuild = startIndexBuild(db.instance, getVersionCache().runningVersion);

  // Migration 082: 이전 Bash 행의 원문 명령을 배경에서 채운다 — 문서 건강 계산이 행마다 payload 를 읽지 않게. 시작을 막지 않는다.
  {
    const target = db;
    startBashCommandBackfill(target.instance, getActiveKey(), () => target === db);
  }

  // 일별 유지보수 스케줄 시작 (시작 시 즉시 + 1시간 인터벌로 날짜 변경 감지)
  startMaintenanceSchedule(db);

  // 버전 체크 스케줄 시작 (시작 시 즉시 + 1시간 인터벌, updateAvailable === false일 때만 호출)
  startVersionCheckSchedule();

  // v24: Behavior Definitions 카탈로그 부팅 동기화 — 글로벌(`~/.claude`) 1회 스캔.
  //  실패해도 부팅은 성공해야 하므로 try/catch로 격리. project chain은 SessionStart에서 lazy 동기화.
  //  추가로, 알려진 모든 cwd(다른 워크스페이스 포함)를 발견해 카탈로그 모집단을 확장한다.
  //  10개가 넘으면 서버를 먼저 열고 뒤에서 나눠 돈다. 그동안의 조회는 DB 에 남은 직전 카탈로그를 본다
  //  (DB 를 처음 만든 부팅이면 동기화된 폴더의 문서부터 차례로 보인다).
  let catalogSynced: Promise<void> = Promise.resolve();
  try {
    const dbInstance = db.instance;
    const knownCwds = discoverKnownCwds(dbInstance);
    logVerbose(`[Server] meta-docs known cwds discovered: ${knownCwds.length}`);

    // DF4: 이전 프롬프트 행의 직접 호출(/이름) 채우기는 카탈로그에 있는 이름만 남기므로 **카탈로그 동기화가 끝난 뒤**
    //  시작한다(먼저 돌면 프로젝트 스킬을 못 찾아 그 호출을 영영 놓친다 — 채우기는 한 번만 돈다).
    const target = db;
    const startSlashBackfill = (): void => {
      startSlashCommandBackfill(dbInstance, getActiveKey(), () => target === db && !stopping);
    };
    if (knownCwds.length <= 10) {
      // 적으면 동기 부팅 (즉시 일관성 확보).
      bootstrapMetaDocsSync(dbInstance, { activeCwds: knownCwds });
      startSlashBackfill();
    } else {
      // 많으면 글로벌만 동기 처리, cwd별 동기화는 백그라운드로.
      bootstrapMetaDocsSync(dbInstance);
      catalogSynced = syncCwdsInBackground(dbInstance, knownCwds);
      void catalogSynced.then(startSlashBackfill);
    }
  } catch (e) {
    console.error('[Server] meta-docs bootstrap sync failed:', e);
  }

  // 문서 건강 계산은 Worker 에서(5.0.0) — 동기 계산이 이벤트 루프를 막아 /api/status 까지 수 초 멈췄다.
  //   Worker 가 뜨지 못해도 메인 스레드에서 대신 계산하지 않는다(화면은 '읽지 못함', 실행기가 간격을 두고 다시 띄운다).
  docsHealthRunner = createWorkerRunner(dbPath);
  setDocsHealthRunner(docsHealthRunner);
  // 화면 조회(GET)도 Worker 에서 — 디스크를 기다리는 조회 하나가 훅·프록시·화면 파일을 멈추지 않게.
  // 집계의 마지막 답은 다시 켠 뒤에도 바로 준다. 켠 직후에는 홈이 쓰는 집계를 미리 센다.
  const written = db.instance.query('SELECT total_changes() AS n');
  const answers = withLastAnswers(createReadRunner(dbPath, graphStart.watch), {
    dbPath, version: getVersionCache().currentVersion, changeCount: () => (written.get() as { n: number }).n,
  });
  setAnswerCache(answers);
  setReadRunner(answers);
  const main = db.instance;
  stopAlertWatch = startAlertWatch(main, async (now) =>
    withoutClosedTalks(main, await answers.alertFacts(now), { talks: () => runningTalks(main), processes: readProcesses }));
  setTimeout(() => { if (getAnswerCache() === answers) void answers.warm(); }, HOME_WARM_DELAY_MS).unref?.();

  // 문서 건강(/api/docs-health) 예열 — 서버가 뜬 뒤 배경에서 기본 매개변수의 계산을 띄워 캐시를 채운다.
  //   Worker 면 띄우기만 하고 바로 돌아온다. 시작을 막지 않고, 실패해도 조용히 넘긴다.
  //   동기화가 덜 된 카탈로그로 계산한 값이 캐시에 남지 않게 카탈로그 동기화가 끝난 뒤에 한다.
  {
    const target = db;
    void catalogSynced.then(() => setTimeout(() => {
      if (target !== db) return;
      try {
        logVerbose(`[Server] docs-health warmed in ${warmDocsHealth(target.instance)}ms`);
      } catch (err) {
        logVerbose(`[Server] docs-health warm-up skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
      // 계산하는 Worker 가 하나라 예열 뒤에 선다. 실패하면 날마다의 정리가 다시 한다.
      judgeAgainIfDropped(target.instance, { now: Date.now(), retentionCutoff: getRetentionCutoffTs() })
        .catch((err: unknown) => console.warn('[docs-health] past turns not judged again:', err));
    }, DOCS_HEALTH_WARM_DELAY_MS).unref?.());
  }

  // 보안 경고 (consistency-hardening P2.1): loopback 이 아닌 주소에 바인딩하면 평문 at-rest
  //   DB(payload·system_prompts)가 네트워크에 노출될 수 있다. 기동은 막지 않고 경고만 — 운영자가
  //   신뢰 네트워크에서만 의도적으로 사용하도록 한다.
  if (isNonLoopbackHost(host)) {
    console.warn(
      `[Server] WARNING non-loopback bind (${host}) — DB is stored unencrypted at rest. ` +
        `Use only on a trusted network.`,
    );
  }

  // 서버 시작
  server = Bun.serve({
    port,
    hostname: host,
    fetch: (req: Request) => handleRequest(req, db!),
    idleTimeout: 0,  // SSE 연결 유지: Bun 기본값 10초 비활성화
  });

  console.log(`[Server] Running on http://${host}:${server.port ?? port}`);
  graphStart.serving();

  // 실행 정보(run/server.json) — 셸 훅·claude() 스니펫·데스크톱 앱이 YAML 없이 지금 포트를 찾는다(runtime-info.ts).
  writeRuntimeInfo({ port: server.port ?? port, host });

  // 데스크톱 앱이 띄운 서버만 — 앱 번들이 지워진 채 120초면 SIGTERM 과 같은 닫기 순서로 내려간다(app-bundle-watch.ts, 5.1 C2).
  //   신호를 자기에게 보내 daemon.gracefulShutdown(이벤트 → close → serve.stop → DB) 한 곳을 그대로 탄다.
  stopBundleWatch?.();
  stopBundleWatch = startAppBundleWatch(undefined, {
    onGone: (bundlePath) => {
      console.warn(`[Server] app bundle ${bundlePath} is gone for 2 minutes — shutting down`);
      process.kill(process.pid, 'SIGTERM');
    },
  });

  // 옛 포트도 함께 받는다 — 포트를 바꾸기 전에 띄운 Claude 세션은 ANTHROPIC_BASE_URL 로 옛 포트를 계속 쓴다.
  //   브라우저 화면 이동만 새 포트로 301(legacy-port.ts) — 옛 북마크가 옛 포트를 닫은 뒤에도 새 포트로 간다.
  //   포트를 명시해 띄운 경우(테스트·임시 인스턴스)는 옛 포트를 잡지 않는다. 다른 프로그램이 쓰고 있으면 경고만.
  if (options.port === undefined) {
    for (const lp of LEGACY_PORTS) {
      try {
        legacyServers.push(Bun.serve({ port: lp, hostname: host, fetch: legacyPortFetch(port, (req: Request) => handleRequest(req, db!)), idleTimeout: 0 }));
        console.log(`[Server] Also listening on legacy port ${lp} (SPYGLASS_LEGACY_PORTS) — clear it once old sessions are gone`);
      } catch (err) {
        console.warn(`[Server] legacy port ${lp} unavailable — old sessions on it will not reach spyglass:`, (err as Error).message);
      }
    }
  }

  // 이 서버가 실제로 받는 주소를 알린다 — Host 검사(DNS rebinding)·Origin 허용이 이 값만 인정한다(served-endpoints).
  registerServedEndpoints({
    ports: [server.port ?? port, ...legacyServers.map((ls) => ls.port ?? 0)],
    hostnames: servedHostnamesForBind(host),
  });

  // 진단 로그가 켜져 있으면 평문 payload 적재 경고를 부팅 배너에 출력.
  logDiagStatus();

  return server;
}

/**
 * 서버 graceful 종료.
 *
 * 시퀀스 (각 단계의 의도):
 *  1. 스케줄러 정리 — startMaintenanceSchedule/startVersionCheckSchedule이 잡고 있는
 *     setInterval을 해제. 이후 단계에서 DB가 닫힌 뒤 콜백이 발화하지 않도록 가장 먼저.
 *  2. server_shutdown 브로드캐스트 + 250ms grace — SSE 클라이언트(대시보드)가
 *     RST 단절이 아닌 명시적 종료 신호를 받게 한다 (EventSource error 이벤트로 인한
 *     불필요한 자동 재연결 시도 회피). grace 짧게 — 사용자 인내심 보호.
 *  3. closeAllConnections — SSE controller.close()로 정상 종료.
 *     `idleTimeout: 0`으로 영구 유지되는 SSE 연결은 server.stop()이 자연 종료까지
 *     무한히 대기할 위험이 있어서 명시 close가 필요 (B 검토).
 *  4. await server.stop() — Bun.serve의 graceful stop. 새 연결 거부 + 활성 HTTP
 *     요청이 응답을 끝낼 때까지 대기.
 *  5. await awaitInFlight — proxy/handler/stream.ts의 fire-and-forget IIFE
 *     (SSE 분석 → DB persist → broadcast)가 남아 있으면 deadline 내에서 대기.
 *     server.stop()은 client 응답만 보장하므로, clone reader의 분석 IIFE는 별도 추적 필요.
 *  6. DB close — IIFE persist까지 끝난 뒤에만 안전.
 *  7. 그래프 close — 네이티브가 닫다가 프로세스를 죽일 수 있어 맨 뒤.
 *
 * 호출자: daemon.gracefulShutdown. deadline guard는 호출자에서 관리하므로
 * 여기서는 awaitInFlight에 timeout만 전달하고 hang 방지에 집중.
 */
export async function stopServer(): Promise<void> {
  // 1. 스케줄러 정리
  stopBundleWatch?.();
  stopBundleWatch = null;
  stopping = true;
  stopMaintenanceSchedule();
  stopVersionCheckSchedule();
  // 문서 건강 Worker — 읽기 전용 핸들이 DB 를 잡고 있으니 DB close 전에 끝낸다.
  //   실행기는 HTTP 가 멈출 때까지 넣어 둔다 — 먼저 빼면 그 사이 온 요청이 메인 스레드에서 계산한다.
  stopAlertWatch?.();
  stopAlertWatch = null;
  docsHealthRunner?.stop();
  getReadRunner()?.stop();
  stopUsageSync?.();
  stopUsageSync = null;
  stopAgainWatch?.();
  stopAgainWatch = null;
  stopIndexBuild?.();
  stopIndexBuild = null;
  graphStart?.stop();
  graphStart = null;
  // 그래프 동기화는 새 tick 만 멈춘다 — timer 가 살아 있으면 DB close 뒤에도 발화한다. 그래프는 맨 뒤(7)에서 닫는다.
  pauseGraphSyncWorker();

  // 2. SSE 종료 신호 + 짧은 grace
  try {
    broadcastUpdate({
      type: 'server_shutdown',
      data: { reason: 'graceful', timeoutMs: SHUTDOWN_TIMEOUT_MS },
    });
  } catch (err) {
    console.warn('[Server] shutdown broadcast failed:', err);
  }
  await new Promise((resolve) => setTimeout(resolve, 250));

  // 3. SSE 연결 정상 close
  closeAllConnections();

  // 카탈로그 동기화를 그친다 — 수동 새로 고침 요청이 줄 선 동기화를 기다리느라 아래의 server.stop() 을 붙잡지 않게.
  stopBackgroundSync();

  // 4. Bun.serve graceful stop (in-flight HTTP 자연 종료 대기)
  if (server) {
    await Promise.all([server.stop(), ...legacyServers.map((s) => s.stop())]);
    server = null;
    legacyServers = [];
    removeRuntimeInfo();
    console.log('[Server] Stopped');
  }

  // 5. fire-and-forget IIFE 완료 대기 (proxy stream 분석/persist/broadcast)
  //   멈추는 사이 온 훅이 맡긴 카탈로그 동기화도 그친다 — 문서 해시 남기기(hook/doc-loads)가 동기화를 기다리느라 제한 시간을 다 쓰지 않게.
  stopBackgroundSync();
  const remaining = getInFlightCount();
  if (remaining > 0) {
    console.log(`[Server] Waiting for ${remaining} in-flight background task(s)...`);
  }
  const drained = await awaitInFlight(SHUTDOWN_TIMEOUT_MS);
  if (!drained) {
    console.warn(
      `[Server] ${getInFlightCount()} in-flight task(s) did not finish within ${SHUTDOWN_TIMEOUT_MS}ms`,
    );
  }

  stopUsageSnapshot();

  // 6. DB close — 닫기 전에 정상 종료 시각을 적어 다음 부팅의 수집 공백이 여기서부터 잡히게 한다.
  if (db) {
    stopCollectionGapTracker(db.instance);
    closeDatabase();
    db = null;
    logVerbose('[Server] Database closed');
  }
  setDocsHealthRunner(null);
  setReadRunner(null);
  setGraphStart(null);
  setAnswerCache(null);
  docsHealthRunner = null;

  // 7. 그래프 close — 쓰기가 막힌 디스크에서는 네이티브가 닫다가 프로세스를 죽인다. 응답과 DB 를 모두 마친 뒤에 닫는다.
  try {
    stopGraphSyncWorker();
  } catch (e) {
    console.warn('[Server] graph sync worker stop error:', e);
  }
}

/**
 * 서버 상태 확인
 */
export function isServerRunning(): boolean {
  return server !== null;
}
