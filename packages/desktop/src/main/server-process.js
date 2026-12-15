/**
 * server-process.js — Bun spyglass 서버 준비 보장 (데스크톱 전용).
 *
 * @description
 *   Electron 메인 프로세스가 BrowserWindow 로딩 전에 호출하여
 *   `http://<host>:<port>/health`(포트는 settings.js 가 정함) 가 준비되어 있는 상태를 보장한다.
 *   앱은 보기 전용이다 — 서버는 앱과 독립해 돌고, 앱이 띄운 서버도 앱 종료에 같이 꺼지지 않는다
 *   (프록시를 쓰는 Claude 세션이 계속 이 서버를 거친다). 그래서 앱 종료 때 서버에 하는 일은 없다.
 *
 * 책임:
 *   1) 기존 spyglass 서버 감지 (health probe) — 있으면 붙는다(attached). 앱이 예전에 띄우고 남긴 서버도 여기로 온다.
 *      1초 시간 초과 한 번으로 "없음" 이라 단정하지 않는다(부하로 순간 느린 서버). 띄운 서버가 준비 전에 끝나면(EADDRINUSE)
 *      다시 물어 살아 있으면 붙는다 — 앱이 꺼지지 않는다(5.1.2).
 *   2) 붙은 서버의 버전이 앱과 다르거나 다른 번들 경로에서 떴으면(앱을 옮김) server-version.js 로 처리
 *      (앱 번들 서버만 멈추고 새 번들 서버로 교체).
 *   3) 서버가 없을 때만 `serve` 를 앱과 떨어진 프로세스로 띄운다(server-child.js spawnDetachedServer).
 *      출력은 `<데이터 폴더>/run/app-server.log` 하나(띄울 때마다 비움).
 *   4) 준비 전에 서버가 끝나면 기다리지 않고 실패하고, 서버 출력 끝 몇 줄을 오류에 담는다(시작 실패 창 '오류 내용').
 *   5) 앱이 켜져 있는 동안 띄운 서버가 끝나면 onManagedExit 구독자(메뉴 막대 tray.js)에 알린다. 자동 재시작은 하지 않는다
 *      — 메뉴 막대 "수집 다시 시작" 을 누르면 restartServer 가 다시 ensureServer 를 부른다.
 *   6) getServerOwner: 메뉴 막대·업데이트가 "앱이 다시 띄울 수 있는 서버인가" 를 묻는다 — 이번에 띄웠든, 예전 앱이 띄우고
 *      남긴 앱 번들 서버에 붙었든 'app'. brew services·개발 서버는 'external'.
 *
 * 의존성:
 *   - `bun` 실행 파일이 PATH 또는 통상 설치 경로(`/opt/homebrew/bin/bun`, `~/.bun/bin/bun`)에 존재(dev 모드).
 *   - 동봉 또는 워크스페이스 위치의 `packages/server/src/index.ts`.
 *
 * 호출 흐름:
 *   main.js (app.whenReady)·메뉴 막대 restartServer
 *     → ensureServer({ port, host })
 *         → probeHealthPatiently  ─[200]→ (버전 확인·교체) → { mode: 'attached' }
 *              (1초 시간 초과면 더 길게 한 번 더)
 *                                 ─[fail]→ spawnDetachedServer(serve) → waitUntilReady() → { mode: 'spawned' }
 *                                            ─[준비 전에 끝남(EADDRINUSE)]→ 다시 묻기 ─[200]→ { mode: 'attached' }
 *     → BrowserWindow.loadURL(`http://${host}:${port}`)
 *   app.on('before-quit') → 서버는 그대로 둔다
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from 'electron';
import { DEFAULT_HOST, DEFAULT_PORT, runtimeInfoPath, spyglassHome } from './settings.js';
import { appBundlePath, fetchServerVersion, decideServerAction, readServerBundle, stopBundledServer } from './server-version.js';
import { SERVER_COMMAND, spawnDetachedServer, stopChild, waitUntilReady } from './server-child.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 모듈 단일 상태 — 동시에 두 번 spawn 되지 않도록 보장.
let managedChild = null;
let managedMode = 'none'; // 'none' | 'attached' | 'spawned'
/** 지금 서버의 배포 채널 — 'packaged'(앱 번들 서버) | 'brew' | 'git' | null(모름). getServerOwner·업데이트 판단에 쓴다. */
let serverChannel = null;
/** 앱이 켜져 있는 동안 이번에 띄운 서버가 끝났을 때 부를 함수들 — 메뉴 막대가 "기록이 멈췄습니다" 를 보인다(tray.js). */
const managedExitListeners = new Set();

const READY_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 200;
/** 준비 시간 초과로 실패한 서버를 끌 때의 유예. */
const SHUTDOWN_GRACE_MS = 5_000;

/** 앱이 띄운 서버의 출력 파일 — 띄울 때마다 비운다(server-child.js spawnDetachedServer). */
export function serverOutputPath(env = process.env) {
  return path.join(spyglassHome(env), 'run', 'app-server.log');
}

/** /health 한 번 묻기의 기본 시간 제한. */
const PROBE_TIMEOUT_MS = 1000;
/**
 * 처음 1초 안에 답이 없을 때(시간 초과) 다시 물을 시간 제한들 — 시작할 때.
 *   떠 있는 서버도 기계 부하·이벤트 루프 막힘으로 순간 1초를 넘길 수 있다. 1초 한 번으로 "서버 없음" 이라 단정하면
 *   서버를 새로 띄우다 EADDRINUSE 로 실패하고 앱이 꺼진다(5.1.2). 연결 거부(정말 서버 없음)는 다시 묻지 않는다 — 기동 시간 그대로.
 */
const START_RETRY_TIMEOUTS_MS = [3000];
/** 띄운 서버가 준비 전에 끝났을 때(포트 사용 중 등) 떠 있는 서버를 다시 물을 시간 제한들. */
const PORT_BUSY_RETRY_TIMEOUTS_MS = [3000, 3000, 3000];

/**
 * GET /health 한 번.
 * @returns {Promise<'up' | 'down' | 'timeout'>} up: 200대 응답, timeout: 시간 안에 답 없음, down: 연결 거부·다른 응답 등
 */
async function checkHealth(host, port, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${host}:${port}/health`, { signal: controller.signal });
    return res.ok ? 'up' : 'down';
  } catch {
    return controller.signal.aborted ? 'timeout' : 'down';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * GET /health 로 spyglass 서버 생존을 timeoutMs 안에 판단한다(한 번).
 * @returns {Promise<boolean>} 200 응답을 받으면 true.
 */
async function probeHealth(host, port, timeoutMs = PROBE_TIMEOUT_MS) {
  return (await checkHealth(host, port, timeoutMs)) === 'up';
}

/**
 * 시간 초과로 답이 없으면 retryTimeoutsMs 순서로 더 길게 다시 묻는다. 연결 거부·다른 응답이면 바로 false.
 * @param {number[]} retryTimeoutsMs
 * @returns {Promise<boolean>}
 */
async function probeHealthPatiently(host, port, retryTimeoutsMs) {
  let status = await checkHealth(host, port, PROBE_TIMEOUT_MS);
  for (const timeoutMs of retryTimeoutsMs) {
    if (status !== 'timeout') break;
    status = await checkHealth(host, port, timeoutMs);
  }
  return status === 'up';
}

/**
 * 시스템에 설치된 `bun` 실행 파일 경로를 결정한다 (dev 모드 전용).
 * Electron GUI 앱은 로그인 셸의 PATH 를 상속받지 못하므로 fallback 경로를 직접 탐색한다.
 * @returns {string} 실행 가능한 bun 경로. 찾지 못하면 'bun' 을 반환(spawn ENOENT 로 실패 노출).
 */
function resolveBunBin() {
  const candidates = [
    process.env.BUN_INSTALL ? path.join(process.env.BUN_INSTALL, 'bin', 'bun') : null,
    path.join(process.env.HOME || '', '.bun', 'bin', 'bun'),
    '/opt/homebrew/bin/bun',
    '/usr/local/bin/bun',
  ].filter(Boolean);

  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  return 'bun';
}

/**
 * spyglass 서버 실행 명령을 결정한다.
 *
 * 두 모드 분기:
 *   - **packaged** (DMG 설치 후 실행): Bun standalone executable 을 직접 실행.
 *     자원 파일은 ASAR 바깥(extraResources)에 동봉되어 있으며 그 절대 경로를
 *     `SPYGLASS_WEB_ROOT` / `SPYGLASS_MIGRATIONS_ROOT` env 로 child 에 주입한다.
 *     `bun` 시스템 설치 불필요.
 *   - **dev** (`bun run desktop:dev`): 시스템 bun + .ts 진입점 직접 실행. env 주입 없이
 *     `import.meta.dir`/`import.meta.url` 기반 워크스페이스 상대 경로로 자원에 도달.
 *
 * @param {{ port: number, host: string }} cfg
 * @returns {{ cmd: string, args: string[], env: Record<string,string> } | null}
 *          진입점/바이너리를 찾지 못하면 null.
 */
function resolveServerLaunch(cfg) {
  const baseEnv = {
    ...process.env,
    // 새 이름(SPYGLASS_SERVER_*, 서버가 가장 먼저 읽음) + 옛 이름 + 구철자 별칭(구버전 server 바이너리 호환) 모두 주입.
    SPYGLASS_SERVER_PORT: String(cfg.port),
    SPYGLASS_SERVER_HOST: cfg.host,
    SPYGLASS_PORT: String(cfg.port),
    SPYGLASS_HOST: cfg.host,
    SPGLASS_PORT: String(cfg.port),
    SPGLASS_HOST: cfg.host,
  };

  if (app.isPackaged) {
    const bin = path.join(process.resourcesPath, 'bin', 'spyglass-server');
    if (!existsSync(bin)) return null;
    // App Translocation 임시 경로에서 돌면 null — 주입하지 않아 서버가 감시하지 않는다(server-version.js isTranslocated).
    const bundle = appBundlePath(process.resourcesPath);
    return {
      cmd: bin,
      args: [SERVER_COMMAND],
      env: {
        ...baseEnv,
        // standalone bin 안의 `import.meta.dir`이 가상 경로라 동적 fs 접근 실패 → env 로 주입.
        SPYGLASS_WEB_ROOT: path.join(process.resourcesPath, 'app', 'web'),
        SPYGLASS_MIGRATIONS_ROOT: path.join(process.resourcesPath, 'app', 'storage', 'migrations'),
        // 동봉 훅 스크립트·프로필 위치(electron-builder.yml extraResources → app/hooks). 내부 주입 전용 —
        //   사용자 설정 키가 아니다. 서버가 이 경로로 훅을 설치·진단한다.
        SPYGLASS_HOOKS_ROOT: path.join(process.resourcesPath, 'app', 'hooks'),
        SPYGLASS_APP_VERSION: app.getVersion(),
        // 띄운 앱 번들 경로 — 서버가 이 경로가 지워진 채 120초면 스스로 내려간다(앱을 지우면 서버도, 5.1 C2).
        //   run/server.json 에도 적혀 옮긴 앱이 붙을 때 교체 판단에 쓴다. 내부 주입 전용(사용자 설정 키 아님).
        ...(bundle ? { SPYGLASS_APP_BUNDLE: bundle } : {}),
        // 배포 채널 표지 — server 가 /api/version 응답에 updateChannel 을 그대로 echo.
        //   web 은 'git' 이외의 채널에서 git pull 기반 배지/모달을 숨긴다.
        //   Electron 자체 update 흐름은 메인 프로세스의 auto-updater.js 가 담당.
        SPYGLASS_UPDATE_CHANNEL: 'packaged',
      },
    };
  }

  // dev: __dirname = packages/desktop/src/main → repoRoot = ../../../..
  const entry = path.resolve(__dirname, '..', '..', '..', 'server', 'src', 'index.ts');
  if (!existsSync(entry)) return null;
  return {
    cmd: resolveBunBin(),
    args: [entry, SERVER_COMMAND],
    env: baseEnv,
  };
}

/**
 * spyglass 서버를 준비 상태로 보장한다.
 * @param {{ port?: number, host?: string }} [opts]
 * @returns {Promise<{ mode: 'attached' | 'spawned', host: string, port: number }>}
 */
export async function ensureServer(opts = {}) {
  const port = opts.port ?? DEFAULT_PORT;
  const host = opts.host ?? DEFAULT_HOST;

  // 1) 이미 떠 있으면 attach — 기존 서버와 공존한다. 단 버전이 앱과 다르면 서버를 누가 돌리느냐로 나눈다(server-version.js):
  //    앱 번들 서버(옛 앱이 남긴 것)만 멈추고 새로 띄운다. 개발 서버·brew 서버는 멈추지 않는다.
  if (await probeHealthPatiently(host, port, START_RETRY_TIMEOUTS_MS)) {
    const server = await fetchServerVersion(host, port);
    const action = decideServerAction({
      server, appVersion: app.getVersion(),
      // 앱을 옮겨 다시 열면 옛 경로를 지켜보는 서버는 곧 내려간다 — 번들 경로가 다르면 교체(5.1 C2).
      serverBundle: readServerBundle(runtimeInfoPath()),
      appBundle: app.isPackaged ? appBundlePath(process.resourcesPath) : null,
    });
    const replaced = action === 'replace' && (await stopBundledServer(runtimeInfoPath(), host, port, probeHealth));
    if (!replaced) return attach(host, port, server, action);
  }

  // 2) spawn
  const launch = resolveServerLaunch({ port, host });
  if (!launch) {
    throw new Error(
      app.isPackaged
        ? 'spyglass-server binary not found in Resources/bin (DMG corrupt?)'
        : 'packages/server entry point not found in dev workspace'
    );
  }

  // 앱과 떨어진 프로세스로 — 앱이 끝나도 서버는 남는다. 출력은 파일로, 준비 전에 실패하면 그 끝 줄을 시작 실패 창에 보인다.
  const { child, tail } = spawnDetachedServer({ ...launch, outputFile: serverOutputPath() });
  child.on('error', () => { /* waitUntilReady 가 실패로 처리 — 처리하지 않은 'error' 로 메인 프로세스가 죽지 않게 */ });

  child.on('exit', (code, signal) => {
    // 앱이 켜져 있는 동안 준비를 마친 서버가 끝났다 — 메뉴 막대에 알린다. 자동 재시작은 하지 않는다(메뉴 막대 "수집 다시 시작").
    //   준비 전에 끝난 경우(포트 사용 중 등)는 알리지 않는다 — ensureServer 가 떠 있는 서버에 붙거나 실패를 돌려준다.
    if (managedChild === child) {
      managedChild = null;
      managedMode = 'none';
      serverChannel = null;
      for (const fn of managedExitListeners) { try { fn({ code, signal }); } catch { /* 구독자 오류는 무시 */ } }
    }
    if (process.env.SPGLASS_DESKTOP_DEBUG) {
      console.log(`[server-process] child exited code=${code} signal=${signal}`);
    }
  });

  try {
    await waitUntilReady({
      probe: () => probeHealth(host, port), child, tail,
      timeoutMs: READY_TIMEOUT_MS, intervalMs: POLL_INTERVAL_MS, label: `${host}:${port}`,
    });
  } catch (err) {
    const exitedBeforeReady = child.exitCode !== null || child.signalCode !== null;
    // 시간 초과로 실패했는데 자식이 아직 돌면 남기지 않는다.
    await stopChild(child, SHUTDOWN_GRACE_MS);
    // 띄운 서버가 준비 전에 끝났다 — 포트를 쥔 서버가 있는데 처음 묻기가 순간 지연으로 놓쳤을 수 있다(EADDRINUSE).
    //   다시 물어 살아 있으면 붙는다. 교체(replace)는 하지 않는다 — 멈추고 다시 띄우다 또 부딪히지 않게, 다음 시작에 맡긴다.
    if (exitedBeforeReady && (await probeHealthPatiently(host, port, PORT_BUSY_RETRY_TIMEOUTS_MS))) {
      return attach(host, port, await fetchServerVersion(host, port), 'leave');
    }
    throw err;
  }
  // 준비 응답이 띄운 자식이 아니라 포트를 쥔 기존 서버에서 왔을 수 있다 — 그 사이 자식이 끝났으면(EADDRINUSE) 기존 서버에 붙은 것.
  if (child.exitCode !== null || child.signalCode !== null) {
    return attach(host, port, await fetchServerVersion(host, port), 'leave');
  }
  managedChild = child;
  managedMode = 'spawned';
  serverChannel = app.isPackaged ? 'packaged' : 'git';
  return { mode: 'spawned', host, port, action: 'ok' };
}

/**
 * 떠 있는 서버에 붙는다.
 * @param {{ version: string, channel: string } | null} server
 * @param {'ok' | 'replace' | 'brew' | 'leave'} action
 */
function attach(host, port, server, action) {
  managedMode = 'attached';
  serverChannel = server?.channel ?? null;
  return { mode: 'attached', host, port, server, action };
}

/**
 * 앱이 켜져 있는 동안 이번에 띄운 서버가 끝나면 부를 함수를 등록한다(자동 재시작은 하지 않는다 — 사용자가 메뉴 막대에서 다시 시작).
 * @param {(e: { code: number | null, signal: string | null }) => void} fn
 * @returns {() => void} 해제 함수
 */
export function onManagedExit(fn) {
  managedExitListeners.add(fn);
  return () => managedExitListeners.delete(fn);
}

/**
 * 현재 관리 모드 — 진단 정보 복사(main.js copyDiagnostics)용.
 * @returns {'none' | 'attached' | 'spawned'}
 */
export function getManagedMode() {
  return managedMode;
}

/**
 * 지금 서버의 배포 채널 — quit-guard.restartCutsSessions(앱 업데이트가 서버를 다시 띄우나)용.
 * @returns {'packaged' | 'brew' | 'git' | string | null}
 */
export function getServerChannel() {
  return serverChannel;
}

/**
 * 서버가 내려갔을 때 앱이 다시 띄울 수 있는가 — 메뉴 막대(tray-state.js)가 "수집 다시 시작" 과 "서버 연결 확인" 을 고른다.
 *   - 'app'      : 이번에 앱이 띄운 서버, 또는 예전 앱이 띄우고 남긴 앱 번들 서버(채널 packaged)에 붙음
 *   - 'external' : brew services·개발 서버 등 다른 것이 돌리는 서버에 붙음 — 앱이 대신 띄우지 않는다
 *   - 'none'     : 서버 없음(시작 전·실패·끝남) — 다시 시작하면 앱이 띄운다
 * @returns {'app' | 'external' | 'none'}
 */
export function getServerOwner() {
  if (managedMode === 'spawned') return 'app';
  if (managedMode === 'attached') return serverChannel === 'packaged' ? 'app' : 'external';
  return 'none';
}
