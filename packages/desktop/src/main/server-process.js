/**
 * server-process.js — Bun spyglass 서버 라이프사이클 관리자 (데스크톱 전용).
 *
 * @description
 *   Electron 메인 프로세스가 BrowserWindow 로딩 전에 호출하여
 *   `http://<host>:<port>/health`(포트는 settings.js 가 정함) 가 준비되어 있는 상태를 보장한다.
 *
 * 책임:
 *   1) 기존 spyglass 서버 데몬 감지 (health probe).
 *   2) 이미 떠 있는 서버의 버전이 앱과 다르면 server-version.js 로 처리(앱 번들 서버만 교체).
 *   3) 데몬이 없을 때만 `bun packages/server/src/index.ts serve` 를 child process 로 spawn.
 *      `start` 가 아니라 `serve` 다 — `start` 는 serve 를 detached 로 다시 띄우고 곧 끝나, 앱이 서버를 쥘 수 없었다
 *      (앱을 종료해도 서버가 남고, 포트 충돌로 바로 실패해도 30초를 기다렸다). server-child.js 참조.
 *   4) Electron 앱 종료 시, **자기가 spawn 한 경우에만** graceful SIGTERM → 5s 후 SIGKILL.
 *   5) 준비 전에 서버가 끝나면 기다리지 않고 실패하고, 서버 출력 끝 몇 줄을 오류에 담는다(시작 실패 창 '오류 내용').
 *   6) 띄운 서버가 앱 모르게 끝나면 onManagedExit 구독자(메뉴 막대 tray.js)에 알린다. 자동 재시작은 하지 않는다.
 *
 * 의존성:
 *   - `bun` 실행 파일이 PATH 또는 통상 설치 경로(`/opt/homebrew/bin/bun`, `~/.bun/bin/bun`)에 존재.
 *   - 동봉 또는 워크스페이스 위치의 `packages/server/src/index.ts`.
 *
 * 호출 흐름:
 *   main.js (app.whenReady)
 *     → ensureServer({ port, host })
 *         → probeHealth(port, host)  ─[200]→ { mode: 'attached' }
 *                                    ─[fail]→ spawn(serve) → waitUntilReady() → { mode: 'spawned', child }
 *     → BrowserWindow.loadURL(`http://${host}:${port}`)
 *
 *   app.on('before-quit')
 *     → shutdownServer()  (spawned 모드에서만 child 종료)
 *
 * 비범위:
 *   - 서버가 중간에 죽었을 때의 자동 재시작은 의도적으로 하지 않는다.
 *     사용자 결정 사항: spyglass 서버 재시작은 사용자에게 맡긴다.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from 'electron';
import { DEFAULT_HOST, DEFAULT_PORT, runtimeInfoPath } from './settings.js';
import { fetchServerVersion, decideServerAction, stopBundledServer } from './server-version.js';
import { SERVER_COMMAND, createOutputTail, stopChild, waitUntilReady } from './server-child.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 모듈 단일 상태 — 동시에 두 번 spawn 되지 않도록 보장.
let managedChild = null;
let managedMode = 'none'; // 'none' | 'attached' | 'spawned'
/** 앱이 띄운 서버가 앱의 종료 요청 없이 끝났을 때 부를 함수들 — 메뉴 막대가 "기록이 멈췄습니다" 를 보인다(tray.js). */
const managedExitListeners = new Set();

const READY_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 200;
const SHUTDOWN_GRACE_MS = 5_000;

/**
 * GET /health 로 spyglass 서버 생존을 1초 안에 판단한다.
 * @returns {Promise<boolean>} 200 응답을 받으면 true.
 */
async function probeHealth(host, port) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1000);
    const res = await fetch(`http://${host}:${port}/health`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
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
  if (await probeHealth(host, port)) {
    const server = await fetchServerVersion(host, port);
    const action = decideServerAction({ server, appVersion: app.getVersion() });
    const replaced = action === 'replace' && (await stopBundledServer(runtimeInfoPath(), host, port, probeHealth));
    if (!replaced) {
      managedMode = 'attached';
      return { mode: 'attached', host, port, server, action };
    }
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

  // 출력은 앱 콘솔로 그대로 넘기면서 끝 몇 줄을 모은다 — 준비 전에 실패하면 시작 실패 창에 보인다("Is port … in use?").
  const child = spawn(launch.cmd, launch.args, {
    env: launch.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
  });
  const tail = createOutputTail();
  child.stdout.on('data', (chunk) => { tail.push(chunk); process.stdout.write(chunk); });
  child.stderr.on('data', (chunk) => { tail.push(chunk); process.stderr.write(chunk); });
  child.on('error', () => { /* waitUntilReady 가 실패로 처리 — 처리하지 않은 'error' 로 메인 프로세스가 죽지 않게 */ });
  managedChild = child;

  child.on('exit', (code, signal) => {
    // 의도된 종료(before-quit 핸들러)에서 발생하는 exit 이벤트는 무시한다.
    // 단, 앱 실행 중 비정상 종료가 발생해도 자동 재시작은 하지 않는다 (사용자 정책).
    if (managedChild === child) {
      // 앱이 끄지 않았는데 끝났다(shutdownServer 는 먼저 managedChild 를 비운다) — 메뉴 막대에 알린다.
      managedChild = null;
      managedMode = 'none';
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
    // 시간 초과로 실패했는데 자식이 아직 돌면 남기지 않는다.
    if (managedChild === child) managedChild = null;
    await stopChild(child, SHUTDOWN_GRACE_MS);
    throw err;
  }
  managedMode = 'spawned';
  return { mode: 'spawned', host, port, action: 'ok' };
}

/**
 * Electron 앱 종료 직전 호출. attached 모드에서는 no-op.
 * @returns {Promise<void>}
 */
export async function shutdownServer() {
  if (managedMode !== 'spawned' || !managedChild) return;

  const child = managedChild;
  managedChild = null;
  managedMode = 'none';

  await stopChild(child, SHUTDOWN_GRACE_MS);
}

/**
 * 앱이 띄운 서버가 앱 모르게 끝나면 부를 함수를 등록한다(자동 재시작은 하지 않는다 — 사용자가 메뉴 막대에서 다시 시작).
 * @param {(e: { code: number | null, signal: string | null }) => void} fn
 * @returns {() => void} 해제 함수
 */
export function onManagedExit(fn) {
  managedExitListeners.add(fn);
  return () => managedExitListeners.delete(fn);
}

/**
 * 현재 관리 모드 (테스트/디버그용).
 */
export function getManagedMode() {
  return managedMode;
}
