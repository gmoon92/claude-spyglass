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
 *   업데이트 제안(auto-updater updateOffer) 변경 → 메뉴 다시 그리기 + 창에 'update:state'(UpdateInfo 모양)
 *   ipcMain 'update:get-state' → 세션 수를 새로 세어 UpdateInfo
 *   ipcMain 'update:apply'     → 창 안 확인 창을 쓰는 화면이면 applyUpdate(이미 확인함), 옛 화면이면 openUpdateDialog(macOS 확인)
 *   ipcMain 'update:dialog-ready' / 'update:open-dialog-ack' → 창 안 확인 창을 띄울 수 있는 화면 기록 / 열었다는 답
 */

import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureServer, shutdownServer, getManagedMode } from './server-process.js';
import { buildAppMenu } from './menu.js';
import {
  startAutoUpdate, setBrewServer, isRelaunchingForUpdate, updateOffer, applyUpdate, openUpdateDialog, refreshActiveSessions, setQuitting,
} from './auto-updater.js';
import { countActiveProxySessions, shouldConfirmQuit, quitConfirmOptions, restartCutsSessions } from './quit-guard.js';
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

  // 새 문서로 이동하면 그 화면이 등록한 창 안 확인 창도 사라진다 — 새 화면이 다시 등록할 때까지 macOS 확인 창을 쓴다.
  const contentsId = win.webContents.id;
  win.webContents.on('did-navigate', () => { dialogPages.delete(contentsId); });
  win.webContents.on('destroyed', () => { dialogPages.delete(contentsId); });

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

/** 창 안 확인 창(웹 UpdateDialog)을 띄울 수 있는 화면 — preload onOpenDialog 를 등록한 우리 화면의 webContents id. */
const dialogPages = new Set();
/** 화면이 확인 창을 열었다고 답하길 기다리는 시간 — 넘으면 macOS 확인 창으로 대신한다. */
const OPEN_ACK_MS = 1500;
let openSeq = 0;
const openAcks = new Map();

/**
 * 창 안 확인 창 열기 — 창을 앞으로 가져오고 화면에 update:open-dialog 를 보낸 뒤, 화면이 열었다고 답하면 true.
 * 등록한 화면이 없거나(서버 시작 실패 창·옛 화면·로딩 중) 답이 없으면 false — auto-updater 가 macOS 확인 창을 쓴다.
 * @returns {Promise<boolean>}
 */
function openDialogInWindow() {
  const win = mainWindow;
  if (!win || win.isDestroyed() || !dialogPages.has(win.webContents.id)) return Promise.resolve(false);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  const id = ++openSeq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { openAcks.delete(id); resolve(false); }, OPEN_ACK_MS);
    openAcks.set(id, () => { clearTimeout(timer); openAcks.delete(id); resolve(true); });
    win.webContents.send('update:open-dialog', id);
  });
}

/** auto-updater 가 쓰는 창·세션 쪽(auto-updater.js ui 참고). 서버 시작 실패 경로도 같은 것을 넣는다(창이 없으면 macOS 창). */
const updateUi = {
  inWindow: () => Boolean(mainWindow && !mainWindow.isDestroyed() && dialogPages.has(mainWindow.webContents.id)),
  openInWindow: openDialogInWindow,
  isForeground: () => BrowserWindow.getFocusedWindow() !== null,
  // 이 업데이트가 다시 시작하는 서버를 거치는 세션만 센다 — 붙은 서버를 그대로 두고 앱만 다시 열면 세션은 끊기지 않는다.
  activeSessions: async (plan) => (restartCutsSessions(plan, getManagedMode()) && serverOrigin
    ? (await countActiveProxySessions(serverOrigin)) ?? 0
    : 0),
  // brew services restart 직후 서버가 다시 뜰 때까지 잠깐 기다렸다 화면을 다시 불러온다.
  onServerRestarted: async () => {
    await new Promise((r) => setTimeout(r, 3000));
    await mainWindow?.loadURL(serverOrigin).catch(() => {});
  },
};

// 화면(웹)의 업데이트 다리(preload.cjs) — 상태 읽기 / [지금 업데이트] / 창 안 확인 창 등록·열었다는 답.
ipcMain.handle('update:get-state', async () => {
  await refreshActiveSessions().catch(() => {});
  return updateOffer.rendererState();
});
ipcMain.handle('update:apply', (event) => {
  if (!fromOurPage(event) || !updateOffer.plan()) return false;
  // 창 안 확인 창을 쓰는 화면은 [지금 업데이트] 를 누르기 전에 이미 확인을 받았다(세션 수 포함).
  //   옛 화면(4.16.x 웹 — 배지를 누르면 바로 apply)은 확인 없이 꺼지지 않게 여기서 한 번 묻는다.
  (dialogPages.has(event.sender.id) ? applyUpdate() : openUpdateDialog()).catch(() => {});
  return true;
});
ipcMain.on('update:dialog-ready', (event, on) => {
  if (!fromOurPage(event)) return;
  if (on === false) dialogPages.delete(event.sender.id);
  else dialogPages.add(event.sender.id);
});
ipcMain.on('update:open-dialog-ack', (_event, id) => { openAcks.get(id)?.(); });

// 제안이 바뀌면 메뉴 항목과 열린 창에 알린다(앱 업데이트·서버 맞추기는 제안 하나).
updateOffer.subscribe((state) => {
  buildAppMenu(updateOffer.plan());
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('update:state', state);
});

app.whenReady().then(async () => {
  buildAppMenu();

  try {
    // 포트·호스트: run/server.json(떠 있는 서버) > 환경변수 > config/application.yml > 기본 — settings.js.
    const { port, host } = resolveServerAddress();
    const result = await ensureServer({ port, host });
    serverOrigin = `http://${result.host}:${result.port}`;

    mainWindow = createMainWindow();
    await mainWindow.loadURL(serverOrigin);

    // 업데이트 확인(제안만, 설치·재시작은 확인 창에서 고른 뒤) — 창 표시 뒤 시작해 첫 화면을 막지 않는다.
    startAutoUpdate(serverOrigin, { ui: updateUi });
    // 붙은 brew services 서버가 앱보다 옛 버전이면 같은 제안에 합친다(서버 맞추기를 따로 묻지 않는다).
    //   앱 번들 서버는 ensureServer 가 이미 교체했다. 개발 서버(git)는 건드리지 않는다.
    if (result.mode === 'attached' && result.server) setBrewServer(result.server);
  } catch (err) {
    // 서버를 못 띄워도 업데이트 확인은 돈다 — 서버 주소가 없으면 GitHub 에 직접 묻는다(update-source). 서버 문제를
    //   새 버전이 고쳤을 수 있으니 같은 제안을 알린다 — 창 안 확인 창이 없으니 알림을 누르면 macOS 확인 창(4.16.2).
    startAutoUpdate(serverOrigin, { ui: updateUi });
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
