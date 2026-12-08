/**
 * auto-updater.js — 묻지 않는 자동 업데이트 (무료 배포: ad-hoc 서명 + 개인 Homebrew tap).
 *
 * @description
 *   electron-updater(Squirrel.Mac)는 Apple Developer ID 서명이 있어야 동작하므로, 설치를 맡은 brew 에 업데이트도 맡긴다.
 *   사용자에게 묻지 않는다(2026-12-08 사용자 결정 — "확인 없이 백그라운드에서 자동 업데이트"):
 *
 *     1) 시작 시 + CHECK_INTERVAL_MS 마다 + 창 포커스 때(최소 FOCUS_MIN_INTERVAL_MS 간격) 서버 /api/version 의
 *        latestTag 와 app.getVersion() 비교(update-source.js). GitHub 확인은 서버 한 곳만 한다 — 앱이 REST API 를
 *        직접 부르면 비인증 한도를 나눠 써 403 으로 막힌다. 서버가 응답 못 하면 아무것도 하지 않는다.
 *     2) 새 버전 + brew cask 설치 → 뒤에서 `brew upgrade --cask`(brew-upgrade.js). 끝나면 macOS 알림 하나 띄우고,
 *        사용자가 앱을 보고 있지 않을 때(창 포커스가 없을 때) 조용히 재시작한다 — 작업 중 화면이 갑자기 꺼지지 않게.
 *     3) 새 버전 + DMG 직접 설치 → 자동 설치 불가. 클릭하면 다운로드 페이지가 열리는 알림만.
 *     4) 실패 → 알림 하나(클릭 시 다운로드 페이지). 모달 창 없음.
 *   메뉴 "Check for Updates…"(명시 요청)만 결과를 창으로 보여 준다. 이때는 서버에 재확인을 요청(?recheck=1)하고,
 *   서버가 조회 중(checking)이면 3초 뒤 한 번 더 받아 그 값으로 판단한다. 주기(CHECK_INTERVAL_MS, 서버와 같은 15분)·
 *   포커스 확인은 서버의 마지막 값을 읽기만 한다.
 *
 *   서버: 앱이 붙은 brew services 서버가 앱과 다른 버전이면 묻지 않고 brew upgrade + services restart(autoUpgradeServer).
 *         앱 번들 서버는 server-process.ensureServer 가 이미 교체한다. 개발 서버(git)는 건드리지 않는다.
 *
 * 호출 흐름:
 *   main.js (창 표시 후) → startAutoUpdate(serverOrigin) → checkForUpdates({ interactive: false }) 즉시 + 주기 + 창 포커스
 *   main.js (attach 결과 action === 'brew') → autoUpgradeServer(server, reload)
 *   menu.js Help > "Check for Updates…" → checkForUpdates({ interactive: true })
 */

import { app, BrowserWindow, dialog, Notification, shell } from 'electron';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isBrewInstall, upgradeWithBrew, upgradeServerWithBrew, CASK_FULL_NAME, FORMULA_FULL_NAME } from './brew-upgrade.js';
import { fetchLatestRelease as fetchReleaseFromServer, createCheckGate, CHECK_INTERVAL_MS, FOCUS_MIN_INTERVAL_MS } from './update-source.js';

/** 같은 실행 안에서 업그레이드를 두 번 돌리지 않는다(주기 확인이 겹칠 때). */
let upgrading = false;
/** 설치를 마치고 재시작을 기다리는 중. */
let relaunchPending = false;
/** brew 가 아직 새 버전을 모르는(tap 갱신 전) 릴리스 — 이번 실행에서는 다시 시도하지 않는다. */
const tapNotReady = new Set();
/** 최신 태그를 물어볼 서버 origin — startAutoUpdate 가 정한다. 그 전(서버 준비 전)의 확인은 실패로 처리. */
let serverOrigin = null;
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
 * 'v2.9.0', 'V 2.9.0 ', '2.9.0' 등을 '2.9.0' 으로 정규화한다.
 * 비교/표시 양쪽에서 사용 — packages/web/assets/js/version-check.js 의 normalizeTag 와 동일 규칙.
 */
function normalizeTag(s) {
  if (typeof s !== 'string') return '';
  return s.trim().replace(/^[vV]/, '');
}

/**
 * '2.9.0' → [2, 9, 0]. pre-release 접미사(`-rc.1` 등)는 제거 후 비교.
 * 형식이 안 맞으면 null.
 */
function parseSemver(s) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(normalizeTag(s));
  if (!m) return null;
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
}

/**
 * @returns {-1 | 0 | 1 | null} -1 = a<b, 0 = 같음, 1 = a>b, null = 비교 불가.
 */
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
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

/** 앱 창 중 포커스된 것이 있으면 사용자가 보고 있는 중이다. */
function userIsLooking() {
  return BrowserWindow.getAllWindows().some((w) => w.isFocused());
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

/**
 * 설치를 마친 뒤 재시작 — 지금 앱을 보고 있지 않으면 바로, 보고 있으면 다른 곳으로 포커스가 옮겨질 때.
 * 재시작 시 main.js before-quit 가 앱이 띄운 서버를 정리하고, 새 앱이 새 서버를 띄운다.
 */
function relaunchWhenIdle() {
  if (relaunchPending) return;
  relaunchPending = true;
  const go = relaunchForUpdate;
  if (!userIsLooking()) { go(); return; }
  app.once('browser-window-blur', () => setTimeout(() => { if (!userIsLooking()) go(); else { relaunchPending = false; relaunchWhenIdle(); } }, 500));
}

/** brew 로 뒤에서 설치 → 알림 → 한가할 때 재시작. 실패는 알림 하나. */
async function installViaBrew(release, interactive) {
  const latest = normalizeTag(release.tag_name);
  if (upgrading || relaunchPending || (!interactive && tapNotReady.has(latest))) return;
  upgrading = true;
  try {
    const { ok, output } = await upgradeWithBrew();
    // brew 가 성공해도 tap 이 아직 옛 버전이면 아무것도 안 바뀐다 — 그때 재시작하면 같은 확인을 반복하는 재시작 루프가 된다.
    if (ok && compareSemver(app.getVersion(), bundleVersionOnDisk() ?? '') !== -1) {
      tapNotReady.add(latest);
      if (interactive) await dialog.showMessageBox({ type: 'info', title: '아직 설치할 수 없습니다', message: `v${latest} 가 Homebrew 에 아직 올라오지 않았습니다. 잠시 후 자동으로 다시 확인합니다.`, buttons: ['확인'] });
      return;
    }
    if (ok) {
      notify('Claude Spyglass 업데이트', `v${latest} 를 설치했습니다. 앱을 쓰지 않을 때 다시 시작합니다.`);
      if (interactive) { relaunchForUpdate(); return; } // 명시 요청이면 바로 재시작
      relaunchWhenIdle();
      return;
    }
    notify('Claude Spyglass 업데이트 실패', `터미널: brew upgrade --cask ${CASK_FULL_NAME}`, () => shell.openExternal(release.html_url).catch(() => {}));
    if (interactive) {
      await dialog.showMessageBox({ type: 'warning', title: '업데이트 실패', message: 'Homebrew 업데이트에 실패했습니다.',
        detail: `터미널에서 직접 실행할 수 있습니다:\n  brew upgrade --cask ${CASK_FULL_NAME}\n\n${output.slice(-800)}`, buttons: ['닫기'] });
    }
  } finally {
    upgrading = false;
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
  const checkFailed = () => dialog.showMessageBox({ type: 'warning', title: '업데이트 확인 실패', message: '최신 버전을 확인하지 못했습니다. 잠시 후 자동으로 다시 확인합니다.', buttons: ['확인'] });
  if (!release) {
    if (interactive) await checkFailed();
    return;
  }
  const cmp = compareSemver(app.getVersion(), release.tag_name);
  if (cmp === null || cmp >= 0) {
    // 서버의 최근 확인이 실패했으면 마지막으로 알던 태그일 뿐이라 "최신" 이라고 단정하지 않는다.
    if (interactive && release.stale) { await checkFailed(); return; }
    if (interactive) await dialog.showMessageBox({ type: 'info', title: '최신 버전입니다', message: `Claude Spyglass v${app.getVersion()} 는 최신 버전입니다.`, buttons: ['확인'] });
    return;
  }
  if (isBrewInstall()) {
    await installViaBrew(release, interactive);
    return;
  }
  // DMG 직접 설치 — 자동 설치 불가. 다운로드 페이지로 가는 알림만.
  const latest = normalizeTag(release.tag_name);
  notify('Claude Spyglass 새 버전', `v${latest} — 클릭하면 다운로드 페이지가 열립니다.`, () => shell.openExternal(release.html_url).catch(() => {}));
  if (interactive) await shell.openExternal(release.html_url).catch(() => {});
}

/**
 * 시작 시 한 번 + 주기 확인 + 창 포커스 때 확인(마지막 확인 뒤 FOCUS_MIN_INTERVAL_MS 가 지났을 때만). 실패는 흐름에 영향 없음.
 * @param {string} origin 앱이 띄우거나 붙은 서버 origin — 최신 태그를 이 서버의 /api/version 에서 읽는다.
 */
export function startAutoUpdate(origin) {
  serverOrigin = origin;
  checkForUpdates().catch(() => {});
  setInterval(() => { checkForUpdates().catch(() => {}); }, CHECK_INTERVAL_MS).unref?.();
  app.on('browser-window-focus', () => {
    if (checkGate.tryEnter()) checkForUpdates().catch(() => {});
  });
}

/**
 * 앱이 붙은 brew services 서버가 앱과 다른 버전이면 묻지 않고 같은 버전으로 올리고 다시 시작한다.
 * 앱 번들 서버는 server-process.ensureServer 가 이미 교체하므로 여기 오지 않는다(server-version.js decideServerAction).
 * @param {{ version: string, channel: string }} server
 * @param {() => void} onRestarted 서버 재시작 후 화면을 다시 불러오는 콜백
 */
export async function autoUpgradeServer(server, onRestarted) {
  const { ok } = await upgradeServerWithBrew();
  if (ok) {
    notify('spyglass 서버 업데이트', `서버를 v${server.version} 에서 앱과 같은 버전으로 올리고 다시 시작했습니다.`);
    onRestarted();
    return;
  }
  notify('spyglass 서버 업데이트 실패', `터미널: brew upgrade ${FORMULA_FULL_NAME} && brew services restart spyglass`);
}
