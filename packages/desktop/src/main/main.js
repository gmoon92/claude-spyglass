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
 *   3) macOS 네이티브 라이프사이클 처리 — window-all-closed(non-quit), activate(re-open), before-quit(서버는 그대로 둔다).
 *   4) 외부 origin 이동/팝업 차단 (보안).
 *
 * 의존성:
 *   - electron 42.x
 *   - ./server-process.js  — Bun 서버 attach/spawn
 *   - ./menu.js            — macOS 메뉴바
 *   - ./context-menu.js    — 오른쪽 누르기 메뉴
 *   - ./window-state.js    — 창 크기·자리·전체 화면 기억
 *   - ./link-target.js     — 링크·놓은 파일이 갈 곳
 *   - ./settings.js        — 서버 주소(run/server.json·환경변수·application.yml 포트)
 *   - ../preload/preload.cjs — Renderer 격리 통신 통로 (업데이트 상태·적용 IPC)
 *
 * 호출 흐름:
 *   electron .   →   app.whenReady()
 *                      → drawAppMenu()
 *                      → ensureServer()  (attach or spawn)
 *                      → createMainWindow()  → loadURL(http://<host>:<port>)
 *                      → startAutoUpdate(serverOrigin)  (서버 시작 실패면 주소 없이 → GitHub 직접 확인) → 시작 실패 창
 *   app.on('window-all-closed')  → macOS 외에서만 quit. macOS 는 메뉴 막대에 남고 Dock 아이콘만 숨긴다(dock-sync.js)
 *   app.on('activate')·second-instance → 창 열기(메뉴 막대 아이콘이 가려졌을 때의 대체 진입점)
 *   메뉴 막대(tray.js) 누르기 → 작은 창(menubar-window.js) → ipcMain 'app:menubar:act'(열기·다시 시작·까닭·진단 정보 복사·업데이트·종료). 종료는 묻지 않고 앱만 끝난다
 *   ipcMain 'app:login-item:get'·'app:login-item:set' → 로그인 시 시작(login-item.js)
 *   ipcMain 'app:summon:get'·'app:summon:set' → 어디서든 작은 창을 부르는 단축키(summon.js)
 *   첫 창·첫 업데이트 확인 뒤 → askLoginAfter → login-ask.js askLoginItemOnce(패키징 macOS 첫 실행에 한 번 묻기, 5.0.0 C1)
 *   ipcMain 'app:brightness:get'·'app:brightness:set' → 밝게, 어둡게, 맥의 설정에 맞춤(brightness.js)
 *   ipcMain 'app:window-face' → 고른 테마의 바탕색과 작은 창의 한 장이 쓸 색(window-face.js)
 *   ipcMain 'app:privacy-mask' → 화면 가리기 상태(메뉴 막대 ④ 이름 가림) · 메뉴 막대 ⑤ → openUpdateFromTray
 *   app.on('before-quit')        → setQuitting 만. 앱은 보기 전용이라 서버를 끄지 않고 묻지도 않는다(server-process.js)
 *   업데이트 제안(auto-updater updateOffer) 변경 → 메뉴 다시 그리기 + 창에 'update:state'(UpdateInfo 모양)
 *   ipcMain 'app:route-ready' → 화면 안에서 옮길 수 있는 화면 기록(page-route.js) — 메뉴 막대로 열 때 다시 불러오지 않는다
 *   ipcMain 'update:get-state' → 세션 수를 새로 세어 UpdateInfo
 *   ipcMain 'update:apply'     → 창 안 확인 창을 쓰는 화면이면 applyUpdate(이미 확인함), 옛 화면이면 openUpdateDialog(macOS 확인)
 *   ipcMain 'update:dialog-ready' / 'update:open-dialog-ack' → 창 안 확인 창을 띄울 수 있는 화면 기록 / 열었다는 답
 */

import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeTheme, powerMonitor, screen, shell, systemPreferences } from 'electron';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureServer, getManagedMode, getServerChannel, getServerOwner, onManagedExit } from './server-process.js';
import { buildAppMenu } from './menu.js';
import {
  startAutoUpdate, setBrewServer, isRelaunchingForUpdate, updateOffer, applyUpdate, openUpdateDialog, refreshActiveSessions, setQuitting,
} from './auto-updater.js';
import { countActiveProxySessions, restartCutsSessions } from './quit-guard.js';
import { resolveServerAddress, DEFAULT_PORT } from './settings.js';
import { startupErrorHtml } from './startup-error.js';
import { startTray } from './tray.js';
import { createDockSync } from './dock-sync.js';
import { loginItemState, setLoginItem } from './login-item.js';
import { askLoginItemOnce } from './login-ask.js';
import { createPageRoutes } from './page-route.js';
import { contextMenuItems, readCopyTarget } from './context-menu.js';
import { desktopText } from './desktop-text.js';
import { linkTarget } from './link-target.js';
import { appLocale, chooseLanguage, languageForPage } from './language.js';
import { createLowPower } from './low-power.js';
import { menubarPageHtml } from './menubar-page.js';
import { createMenubarWindow, MENUBAR_WIDTH } from './menubar-window.js';
import { createFiles } from './files.js';
import { createSummon } from './summon.js';
import { createBrightness } from './brightness.js';
import { findTalkApp } from './talk-app.js';
import { createWindowFace, PLAIN_FACE } from './window-face.js';
import { captureWindowState, loadWindowState, placeOf, resolveWindowState, saveWindowState } from './window-state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// macOS 키체인을 쓰지 않는다 — Electron 은 쿠키 등 저장 데이터 암호화 키를 키체인('<앱> Safe Storage')에 두는데,
//   무료 배포(ad-hoc 서명)는 빌드마다 서명이 바뀌어 업데이트할 때마다 키체인 암호 창이 다시 뜬다.
//   이 앱은 비밀을 저장하지 않는 로컬 대시보드라 키체인이 필요 없다. app ready 전에 설정해야 한다.
if (process.platform === 'darwin') app.commandLine.appendSwitch('use-mock-keychain');

let mainFace = null;
/** app ready 뒤에 부른다. */
function windowFace() {
  mainFace ??= createWindowFace({ readFileSync, writeFileSync }, path.join(app.getPath('userData'), 'window-face.json'));
  return mainFace;
}
const isDark = () => nativeTheme.shouldUseDarkColors;
/** 안내 창에는 테마가 없다(startup-error.js). */
const plainColor = () => (isDark() ? PLAIN_FACE.dark : PLAIN_FACE.light);
function paintWindows() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(windowFace().color(isDark()));
  if (recoveryWindow && !recoveryWindow.isDestroyed()) recoveryWindow.setBackgroundColor(plainColor());
}
nativeTheme.on('updated', paintWindows);

/**
 * 창 머리(web app/window/WindowHead.tsx)가 없는 화면의 끄는 자리. 창에 제목 막대가 없어, 이것이 없으면 옮길 수 없다.
 * 그리기 전, 서버가 답하지 않을 때, 창 머리가 없던 5.7 까지의 화면이 그렇다.
 */
const SPARE_GRIP = 'body:not(:has(> #react-root > .app-shell > .win-head))::before { content: ""; position: fixed; z-index: 2147483647; inset: 0 0 auto; height: 28px; -webkit-app-region: drag; }';

let mainWindow = null;
let serverOrigin = null;
/** 창이 마지막으로 보인 화면의 주소. 창을 닫았다 열거나 앱을 다시 켜면 여기로 온다. 아직 창을 연 적이 없으면 null. */
let lastPlace = null;
const lastUrl = () => serverOrigin + (lastPlace ?? '/');
/** 메뉴 막대(tray.js) — macOS 에서만. */
let tray = null;
/** Dock 아이콘은 창이 있을 때만(메뉴 막대 기획 결정 3) — 1초 안의 연달은 보이기·숨기기는 마지막 것만(dock-sync.js). */
let dockSync = null;
/** 시작(서버 준비·첫 창)이 끝났는가 — 그 전의 activate(첫 실행 때도 온다)로 창을 겹쳐 만들지 않는다. */
let started = false;
/** 마지막 서버 시작 실패 내용 — 메뉴 막대 "진단 정보 복사"·복구 안내 창. */
let lastServerError = null;
/** 열려 있는 복구 안내 창(서버 시작 실패 창과 같은 화면) — 하나만 둔다. */
let recoveryWindow = null;
/**
 * 화면의 가리기 상태(preload 가 <html data-privacy-mask> 를 보고 알린다). null = 이번 실행에서 아직 모름 — 메뉴 막대 ④ 는
 * 가린 것으로 본다(로그인 시 창 없이 시작한 뒤 화면 공유 중에 메뉴를 열어도 세션 이름이 드러나지 않게).
 */
let privacyMask = null;
/** 메뉴 막대 ⑤ 로 업데이트 확인 창을 여는 중 — 다시 눌러도 확인 창을 겹쳐 띄우지 않는다. */
let updateOpening = false;
/** 창 안 확인 창을 띄울 수 있는 화면이 준비되기를 기다리는 함수들(update:dialog-ready). */
const dialogReadyWaiters = new Set();
/** 메뉴 막대 ⑤ 로 창을 새로 열었을 때 화면 준비를 기다리는 최대 시간 — 넘으면 macOS 확인 창(openUpdateDialog). */
const DIALOG_READY_WAIT_MS = 8000;
/** 마지막으로 오른쪽을 누른 자리의 번호·경로 — 메뉴가 뜨기 바로 전에 화면이 알린다(preload). */
let copyTarget = null;
/** 터미널 앱을 찾는 명령 하나의 시간 제한. */
const TALK_APP_TIMEOUT_MS = 3000;
/** 창을 끄는 동안 파일을 계속 쓰지 않게 묶는 시간. */
const WINDOW_STATE_SETTLE_MS = 500;

/**
 * 보안 기본값으로 단일 BrowserWindow 를 생성한다.
 * @returns {BrowserWindow}
 */
function createMainWindow() {
  dockSync?.set(true);
  const stateFs = { readFileSync, writeFileSync, mkdirSync };
  const statePath = path.join(app.getPath('userData'), 'window-state.json');
  const primaryId = screen.getPrimaryDisplay().id;
  const displays = screen.getAllDisplays().sort((a, b) => Number(b.id === primaryId) - Number(a.id === primaryId));
  const saved = loadWindowState(stateFs, statePath);
  lastPlace ??= placeOf(saved?.place);
  const state = resolveWindowState(saved, displays.map((d) => d.workArea));
  const win = new BrowserWindow({
    ...state.bounds,
    // 맥북의 화면 반쪽. 이보다 넓으면 나란히 보기에 놓이지 않는다.
    minWidth: 720,
    minHeight: 600,
    backgroundColor: windowFace().color(isDark()),
    // 제목 막대를 숨기고 창의 단추 셋은 메뉴 판 안에 둔다. 끄는 자리와 두 번 눌러 키우는 자리는 화면의 창 머리와 메뉴의 빈 곳이다
    //   (packages/web app/window/frame.css 의 -webkit-app-region). 그 자리가 없는 화면에는 SPARE_GRIP 을 깐다.
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 18, y: 19 },
    title: 'Claude Spyglass',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false, // 검색 칸뿐이라 이름·경로에 빨간 밑줄만 생긴다.
      preload: path.join(__dirname, '..', 'preload', 'preload.cjs'),
    },
  });

  // 외부 origin 으로의 이동 차단 — 로컬 spyglass origin 만 허용.
  win.webContents.on('will-navigate', (event, url) => {
    const target = linkTarget(url, serverOrigin);
    if (target.kind === 'ours') return;
    event.preventDefault();
    if (target.kind === 'external') shell.openExternal(url).catch(() => {});
  });

  // 새 창은 만들지 않는다 — ⌘ 를 누르고 누른 우리 링크는 같은 창에서, 바깥 링크는 브라우저로.
  win.webContents.setWindowOpenHandler(({ url }) => {
    const target = linkTarget(url, serverOrigin);
    if (target.kind === 'ours') showRoute(win, target.route);
    if (target.kind === 'external') shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  attachContextMenu(win);

  // 새 문서로 이동하면 그 화면이 등록한 창 안 확인 창·화면 안 이동도 사라진다 — 새 화면이 다시 등록할 때까지 macOS 확인 창을 쓴다.
  const contentsId = win.webContents.id;
  win.webContents.on('dom-ready', () => { win.webContents.insertCSS(SPARE_GRIP).catch(() => {}); });
  win.webContents.on('did-navigate', () => { dialogPages.delete(contentsId); foundPages.delete(contentsId); pageRoutes.setReady(contentsId, false); });
  win.webContents.on('render-process-gone', () => { pageRoutes.setReady(contentsId, false); });
  win.webContents.on('destroyed', () => { dialogPages.delete(contentsId); foundPages.delete(contentsId); pageRoutes.setReady(contentsId, false); });

  win.once('ready-to-show', () => {
    win.show();
    // 보인 뒤에 바꾼다 — 전체 화면을 끝냈을 때 돌아갈 크기가 남는다.
    if (state.fullScreen) win.setFullScreen(true);
  });

  let saveTimer = null;
  const saveNow = () => { clearTimeout(saveTimer); saveWindowState(stateFs, statePath, { ...captureWindowState(win), place: lastPlace }); };
  const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, WINDOW_STATE_SETTLE_MS); };
  for (const changed of ['resize', 'move', 'enter-full-screen', 'leave-full-screen']) win.on(changed, saveSoon);
  const keepPlace = (url) => {
    if (!serverOrigin || !url.startsWith(`${serverOrigin}/`)) return;
    lastPlace = placeOf(url.slice(serverOrigin.length));
    saveSoon();
  };
  const tellFullScreen = () => { if (!win.isDestroyed()) win.webContents.send('app:full-screen', win.isFullScreen()); };
  for (const changed of ['enter-full-screen', 'leave-full-screen']) win.on(changed, tellFullScreen);
  win.webContents.on('dom-ready', tellFullScreen);
  win.webContents.on('did-navigate', (_event, url) => keepPlace(url));
  win.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame) keepPlace(url); });
  // 세 손가락으로 쓸기. 두 손가락은 화면이 알린다(app:travel).
  win.on('swipe', (_event, direction) => { if (direction === 'left') travel('back'); else if (direction === 'right') travel('forward'); });
  win.on('close', saveNow);
  win.on('closed', () => {
    clearTimeout(saveTimer);
    if (mainWindow === win) mainWindow = null;
  });

  return win;
}

/** 메뉴 막대의 작은 창. panel 이라 눌러도 다른 앱이 뒤로 가지 않고, 전체 화면 위에도 뜬다. */
function makeMenubarWindow() {
  const win = new BrowserWindow({
    width: MENUBAR_WIDTH, height: 1, show: false, type: 'panel', frame: false, transparent: true, hasShadow: true,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
      preload: path.join(__dirname, '..', 'preload', 'preload.cjs'),
    },
  });
  win.setAlwaysOnTop(true, 'pop-up-menu');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return win;
}

const menubarWindow = createMenubarWindow({
  makeWindow: makeMenubarWindow,
  getOrigin: () => serverOrigin,
  ownPage: (page) => 'data:text/html;charset=utf-8,' + encodeURIComponent(menubarPageHtml(page, { since: tray?.lastOkAt() ?? null, now: Date.now(), locale: appLocale(), colors: windowFace().page() })),
  areaOf: (icon) => screen.getDisplayMatching(icon).workArea,
});

/** 오른쪽 누르기 메뉴 — 보여 줄 것이 없으면 띄우지 않는다. */
function attachContextMenu(win) {
  win.webContents.on('context-menu', (_event, params) => {
    const target = copyTarget;
    copyTarget = null;
    const items = contextMenuItems(params, target, desktopText(appLocale()).menu, (text) => clipboard.writeText(text), files.reveal);
    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window: win });
  });
}

/**
 * 서버 기동 실패 창 — 무엇이 안 됐는지·해 볼 일·오류 원문(접힘)을 시스템 언어로 보인다(startup-error.js).
 * 별도 다이얼로그 모듈 없이 BrowserWindow + data: URL 로 처리한다.
 */
function showStartupError(message) {
  // 메뉴 막대에서 여러 번 눌러도 안내 창은 하나 — 열려 있으면 내용만 바꿔 앞으로.
  if (recoveryWindow && !recoveryWindow.isDestroyed()) recoveryWindow.close();
  dockSync?.set(true);
  const win = new BrowserWindow({
    width: 600,
    height: 420,
    backgroundColor: plainColor(),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // 안내 문구의 포트는 앱이 띄우려던 주소와 같게(설정 파일·환경변수로 바꿨을 수 있다).
  let port = DEFAULT_PORT;
  try { port = resolveServerAddress().port; } catch { /* 기본 포트로 안내 */ }
  const html = startupErrorHtml(message, { locale: appLocale(), port });
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  recoveryWindow = win;
  attachContextMenu(win);
  win.on('closed', () => { if (recoveryWindow === win) recoveryWindow = null; });
}

/**
 * 창 열기 — 메뉴 막대 ⑥·① 과 다시 실행(Finder·Spotlight, activate·second-instance). 창이 없으면 만든다. 서버 주소가 없으면(시작 실패) 복구 안내 창.
 * @param {string} [route] 갈 화면. 예: '/', '/settings#hooks'. 떠 있는 화면이 스스로 옮길 수 있으면 맡기고, 아니면 다시 불러온다(page-route.js).
 *   주지 않으면 떠 있던 창은 그대로 앞으로 오고, 닫혀 있던 창은 보던 화면으로 열린다.
 */
function openWindow(route) {
  if (!serverOrigin) { showRecovery(); return; }
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
    mainWindow.loadURL(route ? serverOrigin + route : lastUrl()).catch(() => {});
    return;
  }
  if (route) showRoute(mainWindow, route);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/** 떠 있는 창의 화면을 옮긴다 — 화면이 스스로 옮길 수 없으면 다시 불러온다. */
function showRoute(win, route) {
  if (!pageRoutes.open(win.webContents, route)) win.loadURL(serverOrigin + route).catch(() => {});
}

/** 앱 메뉴의 설정·화면 이동. */
function goTo(route) {
  if (started) openWindow(route);
}

/**
 * 앱 메뉴와 쓸어넘기기의 뒤로·앞으로. 뒤로는 Esc 처럼 한 겹을 먼저 닫고, 닫을 것이 없으면 화면의 history 로 간다(preload).
 * webContents.navigationHistory 는 화면을 누르지 않고 옮긴 길(⌘1~3, 메뉴 막대)을 건너뛰어 쓰지 않는다.
 */
function travel(way) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app:travel', way);
}

/** 앱 메뉴의 찾기 — 화면의 ⌘F 와 같은 일을 시킨다. 창이 닫혀 있으면 검색 칸이 있는 세션 화면을 연다. */
function findInPage() {
  if (!mainWindow || mainWindow.isDestroyed()) { goTo('/sessions'); return; }
  openWindow();
  mainWindow.webContents.send('app:find');
}

function drawAppMenu() {
  buildAppMenu(updateOffer.plan(), { goTo, find: findInPage, travel, pickLanguage });
}

/** 복구 안내 — 서버 시작 실패 창과 같은 화면(startup-error.js: 무엇이 안 됐는지·해 볼 일·오류 원문). */
function showRecovery() {
  showStartupError(lastServerError ?? `spyglass server is not responding: GET ${serverOrigin ?? '(no address)'}/health`);
}

/** 메뉴 막대 "기록이 멈췄습니다 — 다시 시작" — 서버를 다시 준비하고 열린 창을 다시 불러온다. 자동 재시작은 하지 않는다. */
async function restartServer() {
  try {
    const { port, host } = resolveServerAddress();
    const result = await ensureServer({ port, host });
    serverOrigin = `http://${result.host}:${result.port}`;
    lastServerError = null;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(lastUrl()).catch(() => {});
    return true;
  } catch (err) {
    lastServerError = err?.stack || err?.message || String(err);
    return false;
  }
}

/** 창 안 확인 창을 띄울 화면이 준비될 때까지(최대 ms) 기다린다. 이미 준비됐으면 바로. */
function waitForDialogPage(ms) {
  if (updateUi.inWindow()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); dialogReadyWaiters.delete(done); resolve(updateUi.inWindow()); };
    const timer = setTimeout(done, ms);
    dialogReadyWaiters.add(done);
  });
}

/**
 * 메뉴 막대 ⑤ "업데이트 있음" — 창을 열고 기존 업데이트 확인 창(창 안, 안 되면 macOS 확인 창)을 연다(auto-updater
 * openUpdateDialog). 버전별로 한 번 묻는 자동 제안과 같은 확인 창이고, 여는 동안 다시 누르면 무시한다.
 */
async function openUpdateFromTray() {
  if (updateOpening) return;
  updateOpening = true;
  try {
    if (serverOrigin && !updateUi.inWindow()) {
      openWindow();
      await waitForDialogPage(DIALOG_READY_WAIT_MS);
    }
    await openUpdateDialog();
  } finally {
    updateOpening = false;
  }
}

/** 메뉴 막대 "진단 정보 복사" — 앱 버전·서버 주소·관리 모드·마지막 실패 내용(문의할 때 붙여 넣는다). */
function copyDiagnostics() {
  clipboard.writeText([
    `Claude Spyglass ${app.getVersion()} (${process.platform} ${process.arch})`,
    `server: ${serverOrigin ?? 'none'} · mode: ${getManagedMode()} · owner: ${getServerOwner()}`,
    lastServerError ?? 'no server error recorded',
  ].join('\n'));
}

/** IPC 를 보낸 쪽이 우리 서버 화면인가 — 다른 origin(차단돼 있지만 방어)에서 온 업데이트 요청은 무시한다. */
function fromOurPage(event) {
  const url = event.senderFrame?.url ?? '';
  return Boolean(serverOrigin) && url.startsWith(serverOrigin);
}

/** 다시 불러오지 않고 화면 안에서 옮길 수 있는 화면. */
const pageRoutes = createPageRoutes({ getServerOrigin: () => serverOrigin });
ipcMain.on('app:route-ready', (event, on) => {
  if (fromOurPage(event)) pageRoutes.setReady(event.sender.id, on === true);
});

ipcMain.on('app:copy-target', (event, raw) => {
  copyTarget = fromOurPage(event) ? readCopyTarget(raw) : null;
  event.returnValue = null; // 화면이 답을 기다린다(preload sendSync).
});

/** 창 안 확인 창(웹 UpdateDialog)을 띄울 수 있는 화면 — preload onOpenDialog 를 등록한 우리 화면의 webContents id. */
const dialogPages = new Set();
/** 「업데이트 확인…」의 결과를 보일 수 있는 화면 — preload onFound 를 등록한 우리 화면. 5.9 전의 화면은 여기 없다. */
const foundPages = new Set();
/** 화면이 확인 창을 열었다고 답하길 기다리는 시간 — 넘으면 macOS 확인 창으로 대신한다. */
const OPEN_ACK_MS = 1500;
let openSeq = 0;
const openAcks = new Map();

/**
 * 창 안의 안내 열기 — 창을 앞으로 가져오고 화면에 보낸 뒤, 화면이 열었다고 답하면 true.
 * 등록한 화면이 없거나(서버 시작 실패 창·옛 화면·로딩 중) 답이 없으면 false — auto-updater 가 macOS 대화상자를 쓴다.
 * @param {Set<number>} pages 이 안내를 받겠다고 한 화면
 * @returns {Promise<boolean>}
 */
function openInWindow(pages, channel, ...args) {
  const win = mainWindow;
  if (!win || win.isDestroyed() || !pages.has(win.webContents.id)) return Promise.resolve(false);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  const id = ++openSeq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { openAcks.delete(id); resolve(false); }, OPEN_ACK_MS);
    openAcks.set(id, () => { clearTimeout(timer); openAcks.delete(id); resolve(true); });
    win.webContents.send(channel, id, ...args);
  });
}

/** auto-updater 가 쓰는 창·세션 쪽(auto-updater.js ui 참고). 서버 시작 실패 경로도 같은 것을 넣는다(창이 없으면 macOS 창). */
const updateUi = {
  inWindow: () => Boolean(mainWindow && !mainWindow.isDestroyed() && dialogPages.has(mainWindow.webContents.id)),
  openInWindow: () => openInWindow(dialogPages, 'update:open-dialog'),
  showFoundInWindow: (found) => openInWindow(foundPages, 'update:found', found),
  isForeground: () => BrowserWindow.getFocusedWindow() !== null,
  // 이 업데이트가 다시 시작하는 서버를 거치는 세션만 센다 — 붙은 서버를 그대로 두고 앱만 다시 열면 세션은 끊기지 않는다.
  activeSessions: async (plan) => (restartCutsSessions(plan, getServerChannel()) && serverOrigin
    ? (await countActiveProxySessions(serverOrigin)) ?? 0
    : 0),
  // brew services restart 직후 서버가 다시 뜰 때까지 잠깐 기다렸다 화면을 다시 불러온다.
  onServerRestarted: async () => {
    await new Promise((r) => setTimeout(r, 3000));
    await mainWindow?.loadURL(lastUrl()).catch(() => {});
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
  else {
    dialogPages.add(event.sender.id);
    for (const done of dialogReadyWaiters) done();
  }
});

// 가리기 상태 — 메뉴 막대 ④ 가 세션 이름 대신 번호를 보일지(preload.cjs 가 화면 표시를 보고 알린다).
// 언어는 창, 작은 창, 메뉴, 메뉴 막대, 알림이 늘 같다. 창에서 고르면 앱이 따라가고, 메뉴에서 고르면 창이 따라간다.
function useLanguage(lang) {
  if (!chooseLanguage(lang)) return false;
  drawAppMenu();
  tray?.refresh();
  return true;
}
function pickLanguage(lang) {
  // 바뀌지 않았어도 다시 그린다. 맥은 누른 항목에 점을 먼저 옮긴다.
  if (!useLanguage(lang)) drawAppMenu();
  mainWindow?.webContents.send('app:pick-language', lang);
}
ipcMain.on('app:language', (event, lang) => {
  if (fromOurPage(event) && event.sender === mainWindow?.webContents) useLanguage(lang);
});
// 화면의 첫 스크립트보다 먼저 답해야 하므로 기다리게 한다(sendSync). 비밀이 아니라 누가 묻는지 가리지 않는다.
ipcMain.on('app:language:get', (event) => { event.returnValue = languageForPage(); });

// 두 손가락으로 옆으로 쓸기 — 시스템 설정의 「페이지 쓸어넘기기」를 껐으면 따르지 않는다. 고른 적이 없으면 켜진 것이다.
ipcMain.on('app:travel', (event, way) => {
  if (!fromOurPage(event) || event.sender !== mainWindow?.webContents) return;
  if (systemPreferences.getUserDefault('AppleEnableSwipeNavigateWithScrolls', 'string') !== '0') travel(way);
});

ipcMain.on('app:window-face', (event, face) => {
  if (fromOurPage(event) && event.sender === mainWindow?.webContents && windowFace().keep(face)) paintWindows();
});

ipcMain.on('app:privacy-mask', (event, on) => {
  if (!fromOurPage(event)) return;
  privacyMask = on === true;
  tray?.refresh();
});
ipcMain.on('update:found-ready', (event, on) => {
  if (!fromOurPage(event)) return;
  if (on === false) foundPages.delete(event.sender.id);
  else foundPages.add(event.sender.id);
});
ipcMain.on('update:open-dialog-ack', (_event, id) => { openAcks.get(id)?.(); });

// 로그인 시 시작 — 앱 확인 창으로 첫 실행에 한 번 묻는다(askLoginAfter). 앱은 macOS 로그인 항목만 읽고 바꾼다(login-item.js).
ipcMain.handle('app:login-item:get', (event) => (fromOurPage(event) ? loginItemState(app, process.platform) : null));
ipcMain.handle('app:login-item:set', (event, enabled) => (fromOurPage(event) ? setLoginItem(app, process.platform, enabled) : null));

/** 작은 창을 부르는 단축키. 메뉴 막대가 없는 운영체제에서는 쓰지 않는다. */
const summonFile = () => path.join(app.getPath('userData'), 'summon.json');
const summon = createSummon({
  keys: globalShortcut,
  load: () => { try { return JSON.parse(readFileSync(summonFile(), 'utf8')).shortcut; } catch { return null; } },
  save: (shortcut) => { try { writeFileSync(summonFile(), JSON.stringify({ shortcut })); } catch { /* 못 적으면 이번 실행에서만 쓴다 */ } },
  press: () => tray?.toggle(),
});
ipcMain.handle('app:summon:get', (event) => (fromOurPage(event) && tray ? summon.state() : null));
ipcMain.handle('app:summon:set', (event, shortcut) => (fromOurPage(event) && tray ? summon.set(shortcut) : null));

const brightnessFile = () => path.join(app.getPath('userData'), 'brightness.json');
const brightness = createBrightness({
  theme: nativeTheme,
  load: () => { try { return JSON.parse(readFileSync(brightnessFile(), 'utf8')).mode; } catch { return null; } },
  save: (mode) => { try { writeFileSync(brightnessFile(), JSON.stringify({ mode })); } catch { /* 못 적으면 이번 실행에서만 쓴다 */ } },
});
ipcMain.handle('app:brightness:get', (event) => (fromOurPage(event) ? brightness.mode() : null));
ipcMain.handle('app:brightness:set', (event, mode) => (fromOurPage(event) ? brightness.set(mode) : null));

// 기다리는 대화의 터미널 앱 — 찾기와 앞으로 가져오기. 경로는 화면에 주지 않고, 열 때 다시 찾는다.
const talkApp = (talk) => findTalkApp(talk, {
  home: homedir(),
  pidOf: async (id) => {
    try {
      const res = await fetch(`${serverOrigin}/api/this-computer/pid?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(TALK_APP_TIMEOUT_MS) });
      const pid = res.ok ? (await res.json()).data?.pid : null;
      return Number.isInteger(pid) ? pid : null;
    } catch { return null; }
  },
  // lsof 는 못 읽은 프로세스가 하나라도 있으면 1로 끝난다 — 그때까지의 출력을 쓴다.
  run: (program, args) => new Promise((resolve) => {
    execFile(program, args, { timeout: TALK_APP_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }, (_err, stdout) => resolve(stdout ?? ''));
  }),
});
ipcMain.handle('app:talk-app:find', async (event, talk) => (fromOurPage(event) ? (await talkApp(talk))?.name ?? null : null));
ipcMain.handle('app:talk-app:open', async (event, talk) => {
  const found = fromOurPage(event) ? await talkApp(talk) : null;
  return found !== null && (await shell.openPath(found.path)) === '';
});

// 저전력 모드 — 화면의 그림이 멈출 때를 안다. 화면이 처음 물을 때부터 지켜본다.
let lowPower = null;
ipcMain.handle('app:low-power:get', (event) => {
  if (!fromOurPage(event) || process.platform !== 'darwin') return false;
  lowPower ??= createLowPower({
    systemPreferences, powerMonitor,
    run: (program, args) => new Promise((resolve) => { execFile(program, args, { timeout: 5_000 }, (_err, stdout) => resolve(stdout ?? '')); }),
    tell: (on) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send('app:low-power', on); },
  });
  return lowPower.read();
});

// 대화가 남긴 파일 — 화면이 준 경로를 맥의 앱과 Finder 로 보낸다(files.js).
const files = createFiles({
  openPath: (file) => shell.openPath(file),
  showInFolder: (file) => shell.showItemInFolder(file),
  home: homedir(),
  iconOf: (name) => app.getFileIcon(name, { size: 'normal' }),
  stat: (file) => stat(file),
});
ipcMain.handle('app:files:icon', (event, file) => (fromOurPage(event) ? files.icon(file) : null));
ipcMain.handle('app:files:open', (event, file) => (fromOurPage(event) ? files.open(file) : false));
ipcMain.on('app:files:look', (event, file) => { if (fromOurPage(event)) files.look(file, BrowserWindow.fromWebContents(event.sender)); });
ipcMain.on('app:files:drag', (event, file) => { if (fromOurPage(event)) files.drag(file, event.sender); });

// 메뉴 막대의 작은 창이 시키는 일 — 그 창이 보낸 것만 듣는다. 앱의 한 장(menubar-page.js)은 서버 주소가 아니라서 창으로 가린다.
ipcMain.on('app:menubar:resize', (event, height) => { if (menubarWindow.owns(event.sender.id)) menubarWindow.resize(height); });
const menubarActs = {
  close: () => menubarWindow.close(),
  quit: () => app.quit(),
  restart: () => { tray?.restart(); },
  diagnostics: copyDiagnostics,
  recovery: () => { menubarWindow.close(); showRecovery(); },
  update: () => { menubarWindow.close(); openUpdateFromTray().catch(() => {}); },
  open: (route) => {
    if (typeof route !== 'string' || !/^\/(?!\/)/.test(route)) return;
    menubarWindow.close();
    openWindow(route);
  },
};
ipcMain.on('app:menubar:act', (event, act, route) => {
  if (menubarWindow.owns(event.sender.id) && Object.hasOwn(menubarActs, act)) menubarActs[act](route);
});

// 앱이 띄운 서버가 앱 모르게 끝나면 메뉴 막대가 바로 "기록이 멈췄습니다" 를 보인다(server-process onManagedExit).
onManagedExit(() => { tray?.serverExited(); });

// 제안이 바뀌면 메뉴 항목과 열린 창에 알린다(앱 업데이트·서버 맞추기는 제안 하나).
updateOffer.subscribe((state) => {
  drawAppMenu();
  tray?.refresh(); // 업데이트 진행 중이면 메뉴 막대는 판정 전 모양

  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('update:state', state);
});

/** 첫 업데이트 확인을 기다리는 최대 시간 — 네트워크가 느려도 질문이 한없이 밀리지 않게. */
const LOGIN_ASK_WAIT_MS = 15_000;

/**
 * 로그인 시 시작 묻기(5.0.0 C1). 첫 업데이트 확인이 끝나거나 LOGIN_ASK_WAIT_MS 가 지나면 판단한다(login-ask.js).
 * 업데이트 제안이 있으면 업데이트 창이 먼저이므로 이번에는 묻지 않는다. 실패는 앱 시작에 영향이 없다.
 */
async function askLoginAfter(firstCheck) {
  await Promise.race([firstCheck, new Promise((r) => setTimeout(r, LOGIN_ASK_WAIT_MS))]);
  try {
    await askLoginItemOnce({
      app,
      platform: process.platform,
      locale: appLocale(),
      fs: { readFileSync, writeFileSync, mkdirSync },
      statePath: path.join(app.getPath('userData'), 'login-ask.json'),
      updateOffered: () => updateOffer.plan() != null,
      // 창이 있으면 그 창의 시트로 — 부모 없는 macOS 창은 Esc 응답이 첫 버튼과 구별되지 않는다(8b34705 참고).
      showMessageBox: (opts) => (mainWindow && !mainWindow.isDestroyed() ? dialog.showMessageBox(mainWindow, opts) : dialog.showMessageBox(opts)),
    });
  } catch {
    // 묻지 못해도 앱은 그대로 쓴다 — 다음 실행에 다시 판단한다(상태를 남기지 않았으면).
  }
}

app.whenReady().then(async () => {
  brightness.start();
  drawAppMenu();
  if (process.platform === 'darwin') {
    dockSync = createDockSync({ initial: true, show: () => { app.dock?.show(); }, hide: () => { app.dock?.hide(); } });
    // 메뉴 막대는 서버 준비 전부터 보인다(판정 전 모양) — 창을 닫아도 남아 기록 상태를 보인다.
    tray = startTray({
      getOrigin: () => serverOrigin,
      getServerOwner,
      isUpdating: () => updateOffer.rendererState().state === 'installing' || isRelaunchingForUpdate(),
      isMasked: () => privacyMask ?? true,
      popup: menubarWindow,
      open: openWindow,
      restartServer,
    });
    summon.start();
  }

  try {
    // 포트·호스트: run/server.json(떠 있는 서버) > 환경변수 > config/application.yml > 기본 — settings.js.
    const { port, host } = resolveServerAddress();
    const result = await ensureServer({ port, host });
    serverOrigin = `http://${result.host}:${result.port}`;

    mainWindow = createMainWindow();
    await mainWindow.loadURL(lastUrl());

    // 업데이트 확인(제안만, 설치·재시작은 확인 창에서 고른 뒤) — 창 표시 뒤 시작해 첫 화면을 막지 않는다.
    const firstUpdateCheck = startAutoUpdate(serverOrigin, { ui: updateUi });
    // 로그인 시 시작 묻기(5.0.0 C1) — 첫 업데이트 확인이 끝난 뒤(최대 LOGIN_ASK_WAIT_MS). 업데이트 제안이 있으면 다음 실행으로.
    void askLoginAfter(firstUpdateCheck);
    // 붙은 brew services 서버가 앱보다 옛 버전이면 같은 제안에 합친다(서버 맞추기를 따로 묻지 않는다).
    //   앱 번들 서버는 ensureServer 가 이미 교체했다. 개발 서버(git)는 건드리지 않는다.
    if (result.mode === 'attached' && result.server) setBrewServer(result.server);
  } catch (err) {
    // 서버를 못 띄워도 업데이트 확인은 돈다 — 서버 주소가 없으면 GitHub 에 직접 묻는다(update-source). 서버 문제를
    //   새 버전이 고쳤을 수 있으니 같은 제안을 알린다 — 창 안 확인 창이 없으니 알림을 누르면 macOS 확인 창(4.16.2).
    startAutoUpdate(serverOrigin, { ui: updateUi });
    lastServerError = err?.stack || err?.message || String(err);
    showStartupError(lastServerError);
  } finally {
    started = true;
    tray?.serverStarted();
  }
});

// macOS: 창을 모두 닫아도 앱은 메뉴 막대에 남아 기록을 계속한다(⌘Q·메뉴 막대 ⑦ 로만 종료). Dock 아이콘은 창이 있을 때만.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
  dockSync?.set(false);
});

// macOS: 창이 없을 때 다시 실행(Finder·Spotlight)하거나 Dock 아이콘을 누르면 창을 연다 — 메뉴 막대 아이콘이 가려졌을 때의 대체 진입점.
//   첫 실행 때도 activate 가 오므로 시작이 끝난 뒤에만 받는다.
app.on('activate', () => {
  if (started && BrowserWindow.getAllWindows().length === 0) openWindow();
});

// 종료 — 앱은 보기 전용이다. 앱이 띄운 서버도 앱과 떨어진 프로세스라 그대로 돌고(프록시를 쓰는 Claude 세션이 계속 거친다),
//   끊기는 것이 없으므로 묻지 않는다. 종료 요청 표시만 한다 — 업데이트·서버 맞추기 확인 창이 열려 있으면 그 창이
//   사용자 클릭 없이 끝나도 brew 를 돌리지 않는다(auto-updater setQuitting).
app.on('before-quit', () => {
  setQuitting(true);
});

// 다중 인스턴스 방지 — 두 번째 인스턴스는 첫 번째를 활성화하고 자기 자신 종료.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (started) openWindow();
  });
}
