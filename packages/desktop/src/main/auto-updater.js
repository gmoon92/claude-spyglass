/**
 * auto-updater.js — 데스크톱 앱 업데이트: 제안 하나 → 확인 창 → [지금 업데이트] 면 끝까지 (무료 배포: ad-hoc 서명 + 개인 Homebrew tap).
 *
 * @description
 *   electron-updater(Squirrel.Mac)는 Apple Developer ID 서명이 있어야 동작하므로, 설치를 맡은 brew 에 업데이트도 맡긴다.
 *   새 버전이 있으면 "업데이트가 있습니다" 확인 창. [나중에] = 배지 "업데이트 있음" 유지,
 *   [지금 업데이트] = 설치하고 자동으로 다시 시작. 중간 상태는 보이지 않는다. 확인 없이 갑자기 꺼지면 안 된다.
 *   화면 계약: packages/types/src/update.ts.
 *
 *     1) 시작 시 + CHECK_INTERVAL_MS 마다 + 창 포커스 때(최소 FOCUS_MIN_INTERVAL_MS 간격) 확인한다.
 *        - 디스크 번들이 이미 새 버전이면(터미널 brew upgrade, M4) 다시 시작만 남은 제안.
 *        - 최신 태그(update-source.js — 서버 /api/version, 서버가 답하지 못하면 GitHub 리다이렉트)가 새 버전이고
 *          brew cask 설치면 tap 이 그 버전을 알 때만 제안한다(update-retry.js — 모르면 보이지 않고 다시 확인, M7).
 *          DMG 직접 설치면 다운로드 페이지 제안.
 *        - 앱이 붙은 brew services 서버가 목표 버전보다 옛 버전이면 같은 제안에 합친다(setBrewServer, M5).
 *     2) 제안은 update-offer.js 하나 — 메뉴 항목 하나, 화면(IPC update:state, UpdateInfo 모양), 알림(앱이 뒤에 있을 때,
 *        버전마다 한 번). 알림·메뉴·"업데이트 확인…" 은 openUpdateDialog: 창 안 확인 창(IPC update:open-dialog)을 열고,
 *        그럴 수 없을 때(서버 시작 실패 창·옛 화면)만 macOS 확인 창 한 번(quit-guard updateDialogOptions).
 *     3) 확인을 받은 뒤에만 applyUpdate: cask → 붙은 brew 서버(서버에 POST /api/update 로 맡기고 새 버전을 기다림,
 *        옛 서버면 brew 직접 — server-update.js) → 앱 다시 시작(또는 화면 다시 불러오기).
 *        실패는 state 'failed' + 출력 끝 — 창 안이면 화면이 보이고, 아니면 macOS 실패 창.
 *   종료 요청 중(setQuitting)·개발 실행(app.isPackaged=false)에는 brew 를 돌리지 않는다(4.16.2).
 *
 * 호출 흐름:
 *   main.js (창 표시 후, 또는 서버 시작 실패 때 주소 없이) → startAutoUpdate(serverOrigin, { ui })
 *     → checkForUpdates({ interactive: false }) 즉시 + 주기 + 창 포커스
 *   main.js (attach 결과) → setBrewServer(server)
 *   알림 클릭 / menu.js 업데이트 항목 / main.js 옛 화면의 update:apply → openUpdateDialog()
 *   main.js 창 안 확인 창의 update:apply → applyUpdate()
 *   menu.js "업데이트 확인…" → checkForUpdates({ interactive: true })
 */

import { app, dialog, shell } from 'electron';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isBrewInstall, upgradeWithBrew, upgradeServerWithBrew, fetchTapCaskVersion, CASK_FULL_NAME, FORMULA_FULL_NAME } from './brew-upgrade.js';
import { fetchLatestRelease as fetchReleaseFromServer, createCheckGate, releasePageUrl, CHECK_INTERVAL_MS, FOCUS_MIN_INTERVAL_MS } from './update-source.js';
import { createTapRetryGate, classifyUpgrade, compareSemver, normalizeTag, isTapReady } from './update-retry.js';
import { createUpdateOffer } from './update-offer.js';
import { upgradeAttachedServer } from './server-update.js';
import { desktopText } from './desktop-text.js';
import { appLocale } from './language.js';
import { notify } from './notify.js';
import { updateDialogOptions } from './quit-guard.js';

/** 대화상자·알림 문구 — 부를 때마다 앱의 언어로 고른다(app ready 뒤에만 불린다). */
const text = () => desktopText(appLocale());

/** 같은 실행 안에서 업그레이드를 두 번 돌리지 않는다(버튼을 연달아 누를 때·탭 둘). */
let upgrading = false;
/** 업데이트 제안 하나(앱 + 붙은 brew 서버). 알림·메뉴·화면이 같은 상태를 본다. main.js 가 구독해 메뉴·화면에 알린다. */
export const updateOffer = createUpdateOffer({ runningVersion: () => app.getVersion() });
/**
 * 창·세션 쪽 — main.js 가 startAutoUpdate 로 넣는다.
 *   inWindow       : 창 안 확인 창을 띄울 수 있는 화면이 있는가(preload onOpenDialog 를 등록한 우리 화면)
 *   openInWindow   : 그 화면에 확인 창을 열게 한다(창을 앞으로). 화면이 열었다고 답하지 않으면 false(Promise 가능)
 *   showFoundInWindow : 그 화면에 「업데이트 확인…」의 결과를 보이게 한다. 못 보이면 false
 *   isForeground   : 앱 창이 앞에 있는가(알림은 뒤에 있을 때만)
 *   activeSessions : 이 업데이트가 끊는 프록시 세션 수(quit-guard restartCutsSessions)
 *   onServerRestarted : 서버만 올린 뒤 화면 다시 불러오기
 */
let ui = {
  inWindow: () => false,
  openInWindow: () => false,
  showFoundInWindow: () => false,
  isForeground: () => false,
  activeSessions: async () => 0,
  onServerRestarted: async () => {},
};
/**
 * 앱 종료 요청이 들어왔는가 — main.js before-quit 가 켠다(앱 종료는 묻지 않으므로 다시 끄는 일은 없다).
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


/** 업데이트 재시작 중인가 — 메뉴 막대(main.js isUpdating)가 다시 여는 몇 초 동안 판정 전 모양을 보인다. */
let relaunchingForUpdate = false;

/** 업데이트를 마친 재시작 진입점(유일). 서버는 남고, 새 앱이 옛 버전 앱 번들 서버면 새 번들 서버로 바꾼다(server-process ensureServer). */
function relaunchForUpdate() {
  relaunchingForUpdate = true;
  app.relaunch();
  app.quit();
}

/** @returns {boolean} 업데이트 재시작으로 종료하는 중이면 true. */
export function isRelaunchingForUpdate() {
  return relaunchingForUpdate;
}

/** 종료 요청 표시 — main.js before-quit 가 켠다. */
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
 * 새 제안이면 알린다 — 버전마다 한 번, 앱 창이 앞에 있고 창 안 확인 창을 띄울 수 있으면 화면에 맡긴다(결정 8).
 * 알림을 누르면 확인 창(openUpdateDialog). 설치는 확인 뒤에만.
 */
function announce() {
  const p = updateOffer.plan();
  if (!p || !updateOffer.shouldNotify(p.version)) return;
  if (ui.isForeground() && ui.inWindow()) return;
  const t = text();
  notify(t.notify.updateTitle, t.notify.updateBody(p.version), () => { openUpdateDialog().catch(() => {}); });
}

/**
 * 디스크 번들이 실행 중인 앱보다 새 버전이면(앱이 켜진 채 터미널에서 brew upgrade --cask, M4) 다시 시작만 남은 제안.
 * 개발 실행은 번들이 Electron 자체라 보지 않는다.
 */
function offerPendingRestart() {
  if (!app.isPackaged) return;
  const disk = bundleVersionOnDisk();
  if (!disk || compareSemver(app.getVersion(), disk) !== -1) return;
  const cur = updateOffer.get();
  if (cur && compareSemver(cur.version, disk) === 1) return; // 더 새 버전 설치 제안이 이미 있다
  updateOffer.set({ version: disk, kind: 'restart', html_url: releasePageUrl(disk) });
  announce();
}

/**
 * tap 이 새 버전을 알면 제안을 기록하고 알린다(설치 없음). 모르면 보이지 않는다(blocked, M7).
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
    if (!updateOffer.plan()) updateOffer.setBlocked('tap-not-ready');
    return 'not-ready';
  }
  updateOffer.set({ version: latest, kind: 'install', html_url: release.html_url });
  announce();
  return 'offered';
}

/** 앱이 붙은 서버 — brew services 서버면 목표 버전보다 옛 버전일 때 같은 제안에 합친다(M5). 개발 실행은 건드리지 않는다. */
export function setBrewServer(server) {
  if (!app.isPackaged) return;
  updateOffer.setServer(server?.channel === 'brew' && typeof server.version === 'string' ? { version: server.version } : null);
  announce();
}

/**
 * 확인 창 열기 — 알림·메뉴·"업데이트 확인…"·옛 화면의 [업데이트].
 * 창 안 확인 창을 먼저 쓰고, 그럴 수 없을 때만 macOS 확인 창 한 번(세션 수를 같은 창에). 확인 뒤에만 applyUpdate.
 */
export async function openUpdateDialog() {
  const p = updateOffer.plan();
  if (!p || quitting) return;
  if (await ui.openInWindow()) return;
  updateOffer.setActiveSessions(await ui.activeSessions(p));
  const { response } = await dialog.showMessageBox(updateDialogOptions(updateOffer.rendererState(), p, appLocale()));
  // 확인 창이 열린 동안 종료 요청 — 창이 사용자 클릭 없이 0 으로 끝났을 수 있다(setQuitting 참고)
  if (quitting || response !== 0) return;
  await applyUpdate();
}

/** 화면 상태의 세션 수를 새로 센다 — 창 안 확인 창이 열릴 때(main.js update:get-state). */
export async function refreshActiveSessions() {
  const p = updateOffer.plan();
  updateOffer.setActiveSessions(p ? await ui.activeSessions(p) : 0);
}

/**
 * [지금 업데이트] 실행 — 확인을 받은 뒤에만 부른다(창 안 확인 창·macOS 확인 창). 여기서는 다시 묻지 않는다.
 *   download → 다운로드 페이지. 아니면 cask(앱) → formula + services restart(붙은 brew 서버) → 앱 다시 시작 또는 화면 다시 불러오기.
 */
export async function applyUpdate() {
  const p = updateOffer.plan();
  if (!p || upgrading || quitting) return;
  if (p.download) {
    await shell.openExternal(p.download).catch(() => {});
    return;
  }
  if (!app.isPackaged || (p.cask && !brewUpdatable())) return;
  upgrading = true;
  let handedOff = false;
  updateOffer.setFailure(null);
  try {
    if (p.cask) {
      updateOffer.setPhase('install');
      const { ok, output } = await upgradeWithBrew();
      const result = classifyUpgrade({ ok, runningVersion: app.getVersion(), diskVersion: bundleVersionOnDisk() });
      if (result !== 'installed') {
        // not-ready: brew 는 성공했는데 번들이 그대로 — tap 확인 뒤 사이에 어긋났다. 다시 시작하지 않는다(재시작 루프 방지).
        if (result === 'not-ready') tapRetry.markNotReady(p.version);
        await fail(result === 'failed' ? 'brew-failed' : 'other', output, `brew upgrade --cask ${CASK_FULL_NAME}`);
        return;
      }
    }
    if (p.formula) {
      // 붙은 brew services 서버 — 서버에 맡기고 새 버전이 뜰 때까지 기다린다. 옛 서버(4.17.0 전)만 앱이 brew 로 직접(server-update.js).
      updateOffer.setPhase('install');
      const r = await upgradeAttachedServer(serverOrigin, p.version, {
        onPhase: (phase) => updateOffer.setPhase(phase),
        brewFallback: () => upgradeServerWithBrew(),
      });
      if (!r.ok) {
        await fail(r.reason, r.log.join('\n'), `brew upgrade ${FORMULA_FULL_NAME} && brew services restart spyglass`);
        return;
      }
      updateOffer.setServer({ version: p.version });
    }
    updateOffer.setPhase('restart');
    if (p.relaunch) {
      handedOff = true;
      relaunchForUpdate(); // 확인은 설치 전에 받았다(세션 수 포함 — quit-guard restartCutsSessions)
      return;
    }
    await ui.onServerRestarted();
  } finally {
    upgrading = false;
    if (!handedOff) updateOffer.setPhase(null);
  }
}

/**
 * 실패 기록 — 화면은 state 'failed' 로 보인다. 창 안 확인 창을 띄울 수 없으면 macOS 실패 창(지금 버전은 그대로, 명령).
 * @param {string} reason 계약 UpdateFailReason(서버가 준 이유를 그대로 넘기기도 한다)
 */
async function fail(reason, output, command) {
  updateOffer.setPhase(null);
  updateOffer.setFailure(reason, output);
  if (ui.inWindow()) return;
  const t = text();
  await dialog.showMessageBox({ type: 'warning', title: t.updateFailed.title, message: t.updateFailed.message,
    detail: `${t.updateFailed.keepUsing(app.getVersion())}\n\n${t.updateFailed.runYourself}\n  ${command}\n\n${String(output).slice(-800)}`,
    buttons: [t.close] });
}

/**
 * 업데이트 확인 entry point.
 * @param {{ interactive?: boolean }} [opts] interactive=true(메뉴 "업데이트 확인…")면 결과를 보여 준다 —
 *   제안이 있으면 확인 창, 없으면 최신·아직 설치할 수 없음·확인 실패. 창이 열려 있으면 그 안에서 보인다.
 */
export async function checkForUpdates(opts = {}) {
  const interactive = opts.interactive === true;
  checkGate.mark();
  offerPendingRestart();
  // 메뉴 명시 요청만 서버에 재확인을 요청한다 — 주기·포커스 확인은 서버의 마지막 값을 읽는다.
  const release = await fetchLatestRelease(interactive);
  /** @type {'offered' | 'not-ready' | 'skipped' | 'unknown' | 'latest' | 'failed'} */
  let outcome = 'failed';
  if (release) {
    const cmp = compareSemver(app.getVersion(), release.tag_name);
    if (cmp === null || cmp >= 0) {
      // 서버의 최근 확인이 실패했으면 마지막으로 알던 태그일 뿐이라 "최신" 이라고 단정하지 않는다.
      outcome = release.stale ? 'failed' : 'latest';
    } else if (!app.isPackaged) {
      // 개발 실행 — brew 도 알림도 쓰지 않는다. 메뉴로 직접 확인했을 때만 릴리스 페이지를 연다.
      if (interactive) await shell.openExternal(release.html_url).catch(() => {});
      return;
    } else if (isBrewInstall()) {
      outcome = await offerViaBrew(release, interactive);
    } else {
      // DMG 직접 설치 — 자동 설치 불가. 다운로드 페이지 제안(알림은 버전마다 한 번).
      updateOffer.set({ version: normalizeTag(release.tag_name), kind: 'download', html_url: release.html_url });
      announce();
      outcome = 'offered';
    }
  }
  if (!interactive) return;
  if (updateOffer.plan()) { await openUpdateDialog(); return; }
  const kind = outcome === 'latest' || outcome === 'not-ready' ? outcome : 'failed';
  const version = kind === 'latest' ? app.getVersion() : kind === 'not-ready' ? normalizeTag(release.tag_name) : null;
  if (await ui.showFoundInWindow({ kind, version })) return;
  const t = text();
  if (kind === 'latest') {
    await dialog.showMessageBox({ type: 'info', title: t.upToDate.title, message: t.upToDate.message(version), buttons: [t.ok] });
  } else if (kind === 'not-ready') {
    await dialog.showMessageBox({ type: 'info', title: t.notReady.title, message: t.notReady.message(version), buttons: [t.ok] });
  } else {
    await dialog.showMessageBox({ type: 'warning', title: t.checkFailed.title, message: t.checkFailed.message, buttons: [t.ok] });
  }
}

/**
 * 시작 시 한 번 + 주기 확인 + 창 포커스 때 확인(마지막 확인 뒤 FOCUS_MIN_INTERVAL_MS 가 지났을 때만). 실패는 흐름에 영향 없음.
 * 두 번째 부르면 서버 주소·ui 만 바꾸고 확인을 한 번 더 돌린다(주기·포커스는 다시 걸지 않는다).
 * @param {string|null} origin 앱이 띄우거나 붙은 서버 origin — 최신 태그를 이 서버의 /api/version 에서 읽는다.
 *   null(서버를 못 띄움)이면 GitHub 에 직접 묻는다(update-source fetchLatestRelease).
 * @param {{ ui?: Partial<typeof ui> }} [opts] 창·세션 쪽(main.js 가 넣는다, 위 ui 참고)
 * @returns {Promise<void>} 이번 확인이 끝나면 풀린다(실패해도) — 로그인 시 시작 묻기(login-ask.js)가 업데이트 창과 겹치지 않게 기다린다.
 */
export function startAutoUpdate(origin, opts = {}) {
  serverOrigin = origin;
  if (opts.ui) ui = { ...ui, ...opts.ui };
  const first = checkForUpdates().catch(() => {});
  if (started) return first;
  started = true;
  setInterval(() => { checkForUpdates().catch(() => {}); }, CHECK_INTERVAL_MS).unref?.();
  app.on('browser-window-focus', () => {
    if (checkGate.tryEnter()) checkForUpdates().catch(() => {});
  });
  return first;
}
