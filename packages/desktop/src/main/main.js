/**
 * main.js — Electron 메인 프로세스 진입점 (spyglass 데스크톱).
 *
 * @description
 *   웹 대시보드(`packages/web`)를 그대로 띄우는 macOS 데스크톱 셸.
 *   기능 추가 없이 마이그레이션만 수행한다.
 *
 * 책임:
 *   1) Bun spyglass 서버 준비 보장 (server-process.ensureServer).
 *   2) 보안 베스트 프랙티스를 적용한 BrowserWindow 생성 — contextIsolation/sandbox/noNodeIntegration.
 *   3) macOS 네이티브 라이프사이클 처리 — window-all-closed(non-quit), activate(re-open), before-quit(graceful).
 *   4) 외부 origin 이동/팝업 차단 (보안).
 *
 * 의존성:
 *   - electron 42.x
 *   - ./server-process.js  — Bun 서버 attach/spawn
 *   - ./menu.js            — macOS 메뉴바
 *   - ./settings.js        — 서버 주소(run/server.json·환경변수·application.yml 포트)
 *   - ../preload/preload.cjs — Renderer 격리 통신 통로 (업데이트 상태·적용 IPC)
 *
 * 호출 흐름:
 *   electron .   →   app.whenReady()
 *                      → buildAppMenu()
 *                      → ensureServer()  (attach or spawn)
 *                      → createMainWindow()  → loadURL(http://<host>:<port>)
 *                      → startAutoUpdate(serverOrigin)  (서버 시작 실패면 주소 없이 → GitHub 직접 확인) → 시작 실패 창
 *   app.on('window-all-closed')  → macOS 외에서만 quit
 *   app.on('activate')           → 창 0개면 재생성
 *   app.on('before-quit')        → (활성 프록시 세션이 있으면 확인, quit-guard.js) → shutdownServer (spawned 모드만)
 *   업데이트 제안(auto-updater updateOffer) 변경 → 메뉴 다시 그리기 + 창에 'update:state'
 *   ipcMain 'update:get-state' / 'update:apply' → updateOffer 상태 / applyUpdate(사용자가 눌렀을 때만)
 */

import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureServer, shutdownServer, getManagedMode } from './server-process.js';
import { buildAppMenu } from './menu.js';
import { startAutoUpdate, offerServerUpgrade, isRelaunchingForUpdate, updateOffer, serverUpgradeOffer, applyUpdate, setQuitting } from './auto-updater.js';
import {
  countActiveProxySessions, shouldConfirmQuit, quitConfirmOptions, updateConfirmOptions,
  shouldConfirmServerRestart, serverRestartConfirmOptions,
} from './quit-guard.js';
import { resolveServerAddress, DEFAULT_PORT } from './settings.js';
import { startupErrorHtml } from './startup-error.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// macOS 키체인을 쓰지 않는다 — Electron 은 쿠키 등 저장 데이터 암호화 키를 키체인('<앱> Safe Storage')에 두는데,
//   무료 배포(ad-hoc 서명)는 빌드마다 서명이 바뀌어 업데이트할 때마다 키체인 암호 창이 다시 뜬다.
//   이 앱은 비밀을 저장하지 않는 로컬 대시보드라 키체인이 필요 없다. app ready 전에 설정해야 한다.
if (process.platform === 'darwin') app.commandLine.appendSwitch('use-mock-keychain');

// 제목 표시줄을 앱 화면(다크)과 맞춘다 — 시스템이 라이트 모드여도 막대가 밝게 튀지 않게.
nativeTheme.themeSource = 'dark';


let mainWindow = null;
let serverOrigin = null;

/**
 * 보안 기본값으로 단일 BrowserWindow 를 생성한다.
 * @returns {BrowserWindow}
 */
function createMainWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#1a1a1a', // favicon 다크 배경과 정합 — 초기 white flash 방지.
    // 표준 macOS 제목 표시줄 — 눈에 보이는 막대 전체가 창 끌기·더블클릭 확대 영역이다.
    //   예전 hiddenInset(제목 표시줄 숨김)은 끌 곳이 보이지 않아, 끌면 창 대신 화면 글자가 선택됐다(2026-12-09 사용자 제보).
    title: 'Claude Spyglass',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      preload: path.join(__dirname, '..', 'preload', 'preload.cjs'),
    },
  });

  // 외부 origin 으로의 이동 차단 — 로컬 spyglass origin 만 허용.
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(serverOrigin)) {
      event.preventDefault();
      shell.openExternal(url).catch(() => {});
    }
  });

  // 팝업/window.open 차단 → 시스템 브라우저로 위임 (보안 + UX).
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(serverOrigin)) {
      return { action: 'allow' };
    }
    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  return win;
}

/**
 * 서버 기동 실패 창 — 무엇이 안 됐는지·해 볼 일·오류 원문(접힘)을 시스템 언어로 보인다(startup-error.js).
 * 별도 다이얼로그 모듈 없이 BrowserWindow + data: URL 로 처리한다.
 */
function showStartupError(message) {
  const win = new BrowserWindow({
    width: 600,
    height: 420,
    backgroundColor: '#1a1a1a',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // 안내 문구의 포트는 앱이 띄우려던 주소와 같게(설정 파일·환경변수로 바꿨을 수 있다).
  let port = DEFAULT_PORT;
  try { port = resolveServerAddress().port; } catch { /* 기본 포트로 안내 */ }
  const html = startupErrorHtml(message, { locale: app.getLocale(), port });
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}

/** IPC 를 보낸 쪽이 우리 서버 화면인가 — 다른 origin(차단돼 있지만 방어)에서 온 업데이트 요청은 무시한다. */
function fromOurPage(event) {
  const url = event.senderFrame?.url ?? '';
  return Boolean(serverOrigin) && url.startsWith(serverOrigin);
}

/**
 * 업데이트 다시 시작 전 확인 — 종료 확인(before-quit)과 같은 조건(앱이 띄운 서버 + 활성 프록시 세션 1개 이상).
 * 확인은 설치 전에 받고, 설치 뒤 재시작(isRelaunchingForUpdate)은 before-quit 가 다시 묻지 않는다.
 * @returns {Promise<boolean>} 진행해도 되면 true
 */
async function confirmUpdateRestart(version) {
  const managedMode = getManagedMode();
  const count = managedMode === 'spawned' && serverOrigin ? await countActiveProxySessions(serverOrigin) : null;
  if (!shouldConfirmQuit({ managedMode, relaunching: false, count })) return true;
  const { response } = await dialog.showMessageBox(updateConfirmOptions(count, version, app.getLocale()));
  return response === 0;
}

// 화면(웹)의 업데이트 배지가 쓰는 IPC — 상태 읽기 / 사용자가 누른 [업데이트].
ipcMain.handle('update:get-state', () => updateOffer.rendererState());
ipcMain.handle('update:apply', (event) => {
  if (!fromOurPage(event) || !updateOffer.get()) return false;
  applyUpdate().catch(() => {});
  return true;
});
/**
 * 앱이 붙은 brew services 서버를 다시 시작하기 전 확인 — 서버 자체를 다시 시작하므로 모드와 무관하게
 * 활성 프록시 세션이 있으면 묻는다(quit-guard shouldConfirmServerRestart).
 * @returns {Promise<boolean>} 진행해도 되면 true
 */
async function confirmServerRestart(serverVersion) {
  const count = serverOrigin ? await countActiveProxySessions(serverOrigin) : null;
  if (!shouldConfirmServerRestart(count)) return true;
  const { response } = await dialog.showMessageBox(serverRestartConfirmOptions(count, serverVersion, app.getLocale()));
  return response === 0;
}

// 제안이 바뀌면 메뉴 항목과 열린 창에 알린다(화면 배지는 앱 업데이트만 — 서버 맞추기는 메뉴·알림).
updateOffer.subscribe((state) => {
  buildAppMenu(updateOffer.get(), serverUpgradeOffer.get());
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('update:state', state);
});
serverUpgradeOffer.subscribe(() => buildAppMenu(updateOffer.get(), serverUpgradeOffer.get()));

app.whenReady().then(async () => {
  buildAppMenu();

  try {
    // 포트·호스트: run/server.json(떠 있는 서버) > 환경변수 > config/application.yml > 기본 — settings.js.
    const { port, host } = resolveServerAddress();
    const result = await ensureServer({ port, host });
    serverOrigin = `http://${result.host}:${result.port}`;

    mainWindow = createMainWindow();
    await mainWindow.loadURL(serverOrigin);

    // 업데이트 확인(알림만, 설치·재시작은 사용자가 눌렀을 때) — 창 표시 뒤 시작해 첫 화면을 막지 않는다.
    startAutoUpdate(serverOrigin, { confirmRestart: confirmUpdateRestart });

    // 앱만 새 버전이고 brew services 서버가 옛 버전이면 알리기만 한다 — 누르면 확인 후 서버를 맞추고 다시 시작
    //   (사용자 결정: 갑자기 꺼지지 않게). 앱 번들 서버는 ensureServer 가 이미 교체한다.
    if (result.action === 'brew' && result.server) {
      offerServerUpgrade(result.server, {
        confirm: confirmServerRestart,
        // brew services restart 직후 서버가 다시 뜰 때까지 잠깐 기다렸다 화면을 다시 불러온다.
        onRestarted: () => { setTimeout(() => { mainWindow?.loadURL(serverOrigin).catch(() => {}); }, 3000); },
      });
    }
  } catch (err) {
    // 서버를 못 띄워도 업데이트 확인은 돈다 — 서버 주소가 없으면 GitHub 에 직접 묻는다(update-source). 서버 문제를
    //   새 버전이 고쳤을 수 있으니 알림 → 클릭 흐름 그대로 알린다(4.16.2).
    startAutoUpdate(serverOrigin, { confirmRestart: confirmUpdateRestart });
    showStartupError(err?.stack || err?.message || String(err));
  }
});

// macOS: 모든 창이 닫혀도 앱은 dock 에 살아있는 게 표준 (Cmd+Q 로만 종료).
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// macOS: dock 아이콘 클릭 시 창이 없으면 재생성.
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && serverOrigin) {
    mainWindow = createMainWindow();
    mainWindow.loadURL(serverOrigin);
  }
});

// graceful shutdown — spawned 모드일 때만 Bun child SIGTERM.
//   그 전에 앱이 띄운 서버를 프록시로 쓰는 활성 Claude 세션이 있으면 한 번 묻는다(quit-guard.js).
//   업데이트 재시작·이미 떠 있던 서버(attached)·API 실패·세션 0개면 묻지 않는다.
let shuttingDown = false;
let confirming = false;
app.on('before-quit', async (event) => {
  // 종료 요청 표시 — 업데이트·서버 맞추기 확인 창이 열려 있으면 그 창이 사용자 클릭 없이 끝나도 brew 를 돌리지 않는다
  //   (auto-updater setQuitting). 사용자가 아래 종료 확인을 취소하면 다시 끈다.
  setQuitting(true);
  if (shuttingDown) return;
  event.preventDefault();
  if (confirming) return; // 확인 창이 열린 채 다시 종료를 누른 경우 — 창을 겹쳐 띄우지 않는다
  confirming = true;
  try {
    const managedMode = getManagedMode();
    const relaunching = isRelaunchingForUpdate();
    // 묻지 않을 것이 확실하면 API 도 부르지 않는다(종료 지연 0).
    const count = managedMode === 'spawned' && !relaunching && serverOrigin
      ? await countActiveProxySessions(serverOrigin)
      : null;
    if (shouldConfirmQuit({ managedMode, relaunching, count })) {
      const { response } = await dialog.showMessageBox(quitConfirmOptions(count, app.getLocale()));
      if (response !== 0) { setQuitting(false); return; } // 취소 — 앱을 계속 쓴다
    }
  } finally {
    confirming = false;
  }
  shuttingDown = true;
  try {
    await shutdownServer();
  } finally {
    app.exit(0);
  }
});

// 다중 인스턴스 방지 — 두 번째 인스턴스는 첫 번째를 활성화하고 자기 자신 종료.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}
