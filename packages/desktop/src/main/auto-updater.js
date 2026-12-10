/**
 * auto-updater.js — 데스크톱 앱 업데이트: 알림 → 사용자가 누르면 설치·다시 시작 (무료 배포: ad-hoc 서명 + 개인 Homebrew tap).
 *
 * @description
 *   electron-updater(Squirrel.Mac)는 Apple Developer ID 서명이 있어야 동작하므로, 설치를 맡은 brew 에 업데이트도 맡긴다.
 *   사용자 결정(2026-12-10): "업데이트가 있으면 알림이 있고, 누르면 바로 업데이트. 갑자기 꺼지고 바로 업데이트하면 안 된다."
 *   그래서 앱이 스스로 설치하거나 다시 시작하지 않는다. 항상 "알림 → 클릭" 하나다(켜기/끄기 설정 없음).
 *
 *     1) 시작 시 + CHECK_INTERVAL_MS 마다 + 창 포커스 때(최소 FOCUS_MIN_INTERVAL_MS 간격) 서버 /api/version 의
 *        latestTag 와 app.getVersion() 비교(update-source.js). GitHub 확인은 서버 한 곳만 한다 — 서버가 답하지 못할 때만
 *        (서버를 못 띄움·꺼짐) 앱이 GitHub releases/latest 리다이렉트를 직접 읽는다(4.16.2).
 *     2) 새 버전 + brew cask 설치 → tap 이 그 버전을 아는지 확인(`brew outdated --cask`, 설치 없음). 릴리스가 tap 보다
 *        먼저 생기므로 tap 이 모르면 TAP_RETRY_MS 뒤 다시 확인한다(update-retry.js — 예전 영구 Set 은 앱을 다시 켤 때까지
 *        그 버전을 건너뛰어 ~23시간 정체했다).
 *        tap 이 알면 제안만 기록한다(update-offer.js): macOS 알림 한 번 + 앱 메뉴 항목 + 화면(IPC update:state).
 *     3) 사용자가 알림·메뉴·화면 [업데이트] 를 누르면 applyUpdate: 활성 프록시 세션이 있으면 먼저 묻고
 *        (quit-guard updateConfirmOptions) → `brew upgrade --cask` → 번들이 바뀌었으면 다시 시작.
 *     4) 새 버전 + DMG 직접 설치 → 자동 설치 불가. 클릭하면 다운로드 페이지가 열리는 알림만.
 *   메뉴 "Check for Updates…"(명시 요청)는 서버에 재확인을 요청(?recheck=1)하고 결과를 창으로 보여 준다.
 *   새 버전이 준비돼 있으면 그 창에서 [업데이트 후 다시 시작] 을 고를 수 있다.
 *
 *   서버: 앱이 붙은 brew services 서버가 앱과 다른 버전이면 같은 방식으로 알리기만 한다(offerServerUpgrade).
 *         누르면 활성 세션 확인 → brew upgrade + services restart(applyServerUpgrade). 사용자 결정을 서버에도 적용(2026-12-10).
 *         앱 번들 서버는 server-process.ensureServer 가 이미 교체한다. 개발 서버(git)는 건드리지 않는다.
 *
 * 호출 흐름:
 *   main.js (창 표시 후, 또는 서버 시작 실패 때 주소 없이) → startAutoUpdate(serverOrigin, { confirmRestart })
 *     → checkForUpdates({ interactive: false }) 즉시 + 주기 + 창 포커스
 *   main.js ipcMain 'update:apply' / 메뉴 업데이트 항목 / 알림 클릭 → applyUpdate()
 *   main.js (attach 결과 action === 'brew') → offerServerUpgrade(server, reload) → (알림·메뉴 클릭) applyServerUpgrade()
 *   menu.js Help > "Check for Updates…" → checkForUpdates({ interactive: true })
 */

import { app, dialog, Notification, shell } from 'electron';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isBrewInstall, upgradeWithBrew, upgradeServerWithBrew, fetchTapCaskVersion, CASK_FULL_NAME, FORMULA_FULL_NAME } from './brew-upgrade.js';
import { fetchLatestRelease as fetchReleaseFromServer, createCheckGate, CHECK_INTERVAL_MS, FOCUS_MIN_INTERVAL_MS } from './update-source.js';
import { createTapRetryGate, classifyUpgrade, compareSemver, normalizeTag, isTapReady } from './update-retry.js';
import { createUpdateOffer } from './update-offer.js';
import { desktopText } from './desktop-text.js';

/** 대화상자·알림 문구 — 부를 때마다 시스템 언어로 고른다(app ready 뒤에만 불린다). */
const text = () => desktopText(app.getLocale());

/** 같은 실행 안에서 업그레이드를 두 번 돌리지 않는다(버튼을 연달아 누를 때). */
let upgrading = false;
/** 업데이트 제안(알림·메뉴·화면이 같은 상태를 본다). main.js 가 구독해 메뉴·화면에 알린다. */
export const updateOffer = createUpdateOffer();
/** 다시 시작 전 확인(활성 프록시 세션) — main.js 가 startAutoUpdate 로 넣는다. 없으면 묻지 않는다. */
let confirmRestart = async () => true;
/** 앱이 붙은 brew services 서버 맞추기 제안(version = 지금 서버 버전). 메뉴가 구독한다. */
export const serverUpgradeOffer = createUpdateOffer();
/** 서버 업그레이드 다시 시작 전 확인·완료 후 화면 다시 불러오기 — offerServerUpgrade 가 받는다. */
let serverUpgradeHooks = { confirm: async () => true, onRestarted: () => {} };
let serverUpgrading = false;
/**
 * 앱 종료 요청이 들어왔는가 — main.js before-quit 가 켜고, 사용자가 종료 확인을 취소하면 끈다.
 * 확인 창이 열린 채 종료 요청이 오면 모달이 사용자 클릭 없이 끝나는데, 부모 창 없는 macOS 확인 창은 그 결과(
 * NSModalResponseCancel = 0)를 첫 버튼(= 진행)과 구별하지 못한다(Electron message_box_mac.mm — runModal 반환값을
 * 그대로 response 로 넘긴다). 그래서 response 만 믿지 않고, 종료 중이면 확인 뒤에도 brew 를 돌리지 않는다.
 */
let quitting = false;
/** brew 가 아직 새 버전을 모르는(tap 갱신 전) 릴리스 — TAP_RETRY_MS 뒤 다시 시도한다(update-retry.js). */
const tapRetry = createTapRetryGate();
/** 최신 태그를 물어볼 서버 origin — startAutoUpdate 가 정한다. 그 전(서버 준비 전)의 확인은 실패로 처리. */
let serverOrigin = null;
/** 주기·포커스 확인을 이미 걸었는가 — startAutoUpdate 가 두 번 불려도(성공 뒤 실패 경로) 한 번만 건다. */
let started = false;
/** 창 포커스 확인이 다른 확인과 겹치지 않게 하는 최소 간격 게이트. */
const checkGate = createCheckGate({ minIntervalMs: FOCUS_MIN_INTERVAL_MS });

/**
 * 디스크에 있는 이 앱 번들의 버전(…/Contents/Info.plist CFBundleShortVersionString).
 * brew 가 번들을 바꿔도 실행 중인 app.getVersion() 은 그대로라, 실제로 바뀌었는지는 디스크로 본다.
 */
function bundleVersionOnDisk() {
  try {
    const plist = readFileSync(path.resolve(path.dirname(process.execPath), '..', 'Info.plist'), 'utf8');
    return /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * 서버가 알고 있는 최신 릴리스. 서버가 응답 못 하거나 아직 태그를 모르면 null.
 * @param {boolean} recheck 메뉴 명시 요청이면 서버에 재확인을 요청하고 조회가 끝나길 잠시 기다린다(update-source).
 * @returns {Promise<{tag_name: string, html_url: string, stale: boolean} | null>}
 */
async function fetchLatestRelease(recheck) {
  return fetchReleaseFromServer(serverOrigin, { recheck });
}


/** 비모달 macOS 알림. 클릭하면 onClick. 알림을 못 띄우는 환경이면 조용히 넘어간다. */
function notify(title, body, onClick) {
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, silent: true });
    if (onClick) n.on('click', onClick);
    n.show();
  } catch { /* 알림 실패는 업데이트 흐름과 무관 */ }
}

/** 업데이트 재시작 중인가 — main.js before-quit 가 "활성 세션이 끊깁니다" 확인을 건너뛰는 데 쓴다. */
let relaunchingForUpdate = false;

/** 업데이트를 마친 재시작 진입점(유일). 새 앱이 곧 서버를 다시 띄우므로 종료 확인 없이 진행한다. */
function relaunchForUpdate() {
  relaunchingForUpdate = true;
  app.relaunch();
  app.quit();
}

/** @returns {boolean} 업데이트 재시작으로 종료하는 중이면 true. */
export function isRelaunchingForUpdate() {
  return relaunchingForUpdate;
}

/** 종료 요청 표시 — main.js before-quit(켜기)·종료 확인 취소(끄기). */
export function setQuitting(on) {
  quitting = on === true;
}

/**
 * brew 로 업데이트·서버 맞추기를 해도 되는 실행인가 — 패키징된 앱만.
 * 개발 실행(electron ., app.isPackaged=false)은 이 머신에 cask 가 깔려 있으면 isBrewInstall()=true 라 알림을 누르면
 * 진짜 `brew upgrade --cask` 가 돌았다(ops 확인). 개발 실행은 설치된 앱과 무관하니 brew 를 건드리지 않는다.
 */
function brewUpdatable() {
  return app.isPackaged === true && isBrewInstall();
}

/**
 * tap 이 새 버전을 알면 제안을 기록하고 알린다(설치 없음).
 * @returns {Promise<'offered' | 'not-ready' | 'skipped' | 'unknown'>}
 */
async function offerViaBrew(release, interactive) {
  const latest = normalizeTag(release.tag_name);
  if (updateOffer.get()?.version === latest) return 'offered';
  if (!interactive && tapRetry.shouldSkip(latest)) return 'skipped';
  const tap = await fetchTapCaskVersion();
  if (!tap.ok) return 'unknown';
  if (!isTapReady(tap.version, latest)) {
    tapRetry.markNotReady(latest);
    return 'not-ready';
  }
  updateOffer.set({ version: latest, html_url: release.html_url });
  if (updateOffer.shouldNotify(latest)) {
    const t = text();
    notify(t.notify.updateTitle, t.notify.updateBody(latest), () => { applyUpdate().catch(() => {}); });
  }
  return 'offered';
}

/**
 * 사용자가 누른 업데이트 — 확인(활성 세션) → brew 설치 → 번들이 바뀌었으면 다시 시작.
 * 사용자가 누르기 전에는 부르지 않는다(알림 클릭·메뉴 항목·화면 [업데이트]·Check for Updates 창).
 */
export async function applyUpdate() {
  const offer = updateOffer.get();
  if (!offer || upgrading || quitting || !brewUpdatable()) return;
  if (!(await confirmRestart(offer.version))) return;
  if (quitting) return; // 확인 창이 열린 동안 종료 요청 — 창이 사용자 클릭 없이 0 으로 끝났을 수 있다(setQuitting 참고)
  upgrading = true;
  updateOffer.setInstalling(true);
  const t = text();
  try {
    const { ok, output } = await upgradeWithBrew();
    const result = classifyUpgrade({ ok, runningVersion: app.getVersion(), diskVersion: bundleVersionOnDisk() });
    if (result === 'installed') {
      relaunchForUpdate(); // 확인은 설치 전에 받았다 — before-quit 는 다시 묻지 않는다
      return;
    }
    if (result === 'not-ready') {
      // tap 확인 뒤 사이에 무언가 어긋났다 — 재시작하지 않는다(재시작 루프 방지). 다음 주기에 다시 확인.
      tapRetry.markNotReady(offer.version);
      await dialog.showMessageBox({ type: 'info', title: t.notReady.title, message: t.notReady.message(offer.version), buttons: [t.ok] });
      return;
    }
    await dialog.showMessageBox({ type: 'warning', title: t.updateFailed.title, message: t.updateFailed.message,
      detail: `${t.updateFailed.runYourself}\n  brew upgrade --cask ${CASK_FULL_NAME}\n\n${output.slice(-800)}`, buttons: [t.close] });
  } finally {
    upgrading = false;
    updateOffer.setInstalling(false);
  }
}

/**
 * 업데이트 확인 entry point.
 * @param {{ interactive?: boolean }} [opts] interactive=true(메뉴 클릭)면 최신·실패 결과도 창으로 보여 준다.
 */
export async function checkForUpdates(opts = {}) {
  const interactive = opts.interactive === true;
  checkGate.mark();
  // 메뉴 명시 요청만 서버에 재확인을 요청한다 — 주기·포커스 확인은 서버의 마지막 값을 읽는다.
  const release = await fetchLatestRelease(interactive);
  const t = text();
  const checkFailed = () => dialog.showMessageBox({ type: 'warning', title: t.checkFailed.title, message: t.checkFailed.message, buttons: [t.ok] });
  if (!release) {
    if (interactive) await checkFailed();
    return;
  }
  const cmp = compareSemver(app.getVersion(), release.tag_name);
  if (cmp === null || cmp >= 0) {
    // 서버의 최근 확인이 실패했으면 마지막으로 알던 태그일 뿐이라 "최신" 이라고 단정하지 않는다.
    if (interactive && release.stale) { await checkFailed(); return; }
    if (interactive) await dialog.showMessageBox({ type: 'info', title: t.upToDate.title, message: t.upToDate.message(app.getVersion()), buttons: [t.ok] });
    return;
  }
  if (!app.isPackaged) {
    // 개발 실행 — brew 도 알림도 쓰지 않는다. 메뉴로 직접 확인했을 때만 릴리스 페이지를 연다.
    if (interactive) await shell.openExternal(release.html_url).catch(() => {});
    return;
  }
  if (brewUpdatable()) {
    const state = await offerViaBrew(release, interactive);
    if (!interactive) return;
    const latest = normalizeTag(release.tag_name);
    if (state === 'offered') {
      const { response } = await dialog.showMessageBox({ type: 'info', title: t.available.title,
        message: t.available.message(latest), detail: t.available.current(app.getVersion()),
        buttons: [t.available.ok, t.later], defaultId: 0, cancelId: 1 });
      if (response === 0 && !quitting) await applyUpdate();
      return;
    }
    if (state === 'not-ready') {
      await dialog.showMessageBox({ type: 'info', title: t.notReady.title, message: t.notReady.message(latest), buttons: [t.ok] });
      return;
    }
    await checkFailed();
    return;
  }
  // DMG 직접 설치 — 자동 설치 불가. 다운로드 페이지로 가는 알림만.
  const latest = normalizeTag(release.tag_name);
  notify(t.notify.downloadTitle, t.notify.downloadBody(latest), () => shell.openExternal(release.html_url).catch(() => {}));
  if (interactive) await shell.openExternal(release.html_url).catch(() => {});
}

/**
 * 시작 시 한 번 + 주기 확인 + 창 포커스 때 확인(마지막 확인 뒤 FOCUS_MIN_INTERVAL_MS 가 지났을 때만). 실패는 흐름에 영향 없음.
 * 두 번째 부르면 서버 주소·확인 함수만 바꾸고 확인을 한 번 더 돌린다(주기·포커스는 다시 걸지 않는다).
 * @param {string|null} origin 앱이 띄우거나 붙은 서버 origin — 최신 태그를 이 서버의 /api/version 에서 읽는다.
 *   null(서버를 못 띄움)이면 GitHub 에 직접 묻는다(update-source fetchLatestRelease).
 * @param {{ confirmRestart?: (version: string) => Promise<boolean> }} [opts] 업데이트 다시 시작 전 확인(main.js 가 넣는다).
 */
export function startAutoUpdate(origin, opts = {}) {
  serverOrigin = origin;
  if (typeof opts.confirmRestart === 'function') confirmRestart = opts.confirmRestart;
  checkForUpdates().catch(() => {});
  if (started) return;
  started = true;
  setInterval(() => { checkForUpdates().catch(() => {}); }, CHECK_INTERVAL_MS).unref?.();
  app.on('browser-window-focus', () => {
    if (checkGate.tryEnter()) checkForUpdates().catch(() => {});
  });
}

/**
 * 앱이 붙은 brew services 서버가 앱과 다른 버전이면 알리기만 한다(앱 메뉴 항목 + macOS 알림 한 번).
 * 서버를 다시 시작하면 그 서버를 쓰는 프록시 세션이 끊기므로, 사용자가 누를 때만 applyServerUpgrade 가 돈다.
 * 앱 번들 서버는 server-process.ensureServer 가 이미 교체하므로 여기 오지 않는다(server-version.js decideServerAction).
 * @param {{ version: string, channel: string }} server
 * @param {{ confirm?: (serverVersion: string) => Promise<boolean>, onRestarted?: () => void }} [hooks]
 *   confirm: 다시 시작 전 확인(main.js — 활성 세션), onRestarted: 서버 재시작 후 화면 다시 불러오기
 */
export function offerServerUpgrade(server, hooks = {}) {
  if (!app.isPackaged) return; // 개발 실행은 brew services 서버를 건드리지 않는다(brewUpdatable 참고)
  serverUpgradeHooks = { ...serverUpgradeHooks, ...hooks };
  if (!serverUpgradeOffer.set({ version: server.version, html_url: '' })) return;
  if (serverUpgradeOffer.shouldNotify(server.version)) {
    const t = text();
    notify(t.notify.serverTitle, t.notify.serverBody(server.version), () => { applyServerUpgrade().catch(() => {}); });
  }
}

/** 사용자가 누른 서버 맞추기 — 확인(활성 세션) → brew upgrade + services restart → 화면 다시 불러오기. */
export async function applyServerUpgrade() {
  const offer = serverUpgradeOffer.get();
  if (!offer || serverUpgrading || quitting || !app.isPackaged) return;
  if (!(await serverUpgradeHooks.confirm(offer.version))) return;
  if (quitting) return; // 확인 창이 열린 동안 종료 요청(setQuitting 참고)
  serverUpgrading = true;
  serverUpgradeOffer.setInstalling(true);
  try {
    const { ok, output } = await upgradeServerWithBrew();
    if (ok) {
      serverUpgradeOffer.set(null);
      serverUpgradeHooks.onRestarted();
      return;
    }
    const t = text();
    await dialog.showMessageBox({ type: 'warning', title: t.serverFailed.title, message: t.serverFailed.message,
      detail: `${t.updateFailed.runYourself}\n  brew upgrade ${FORMULA_FULL_NAME} && brew services restart spyglass\n\n${output.slice(-800)}`, buttons: [t.close] });
  } finally {
    serverUpgrading = false;
    serverUpgradeOffer.setInstalling(false);
  }
}
