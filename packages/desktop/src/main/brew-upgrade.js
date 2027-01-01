/**
 * brew-upgrade.js — Homebrew 로 설치한 앱을 앱 안에서 업데이트한다.
 *
 * 왜 brew 인가:
 *   macOS 에서 앱이 스스로 갈아끼우는 표준 방식(electron-updater/Squirrel.Mac)은 Apple Developer ID
 *   서명이 있어야 동작한다. spyglass 는 무료 배포(ad-hoc 서명 + 개인 tap)라 그 경로가 막혀 있으므로,
 *   설치를 맡은 brew 에 업데이트도 맡긴다: `brew upgrade --cask gmoon92/spyglass/spyglass-app`.
 *
 * 책임:
 *   - brew 실행 파일 찾기(Dock 에서 연 앱은 PATH 에 /opt/homebrew/bin 이 없다).
 *   - 이 앱이 brew cask 로 설치됐는지 판단(Caskroom 폴더 존재).
 *   - 업그레이드 실행 후 결과 반환 — 재시작은 호출자(auto-updater.js)가 한다.
 *
 * 호출: auto-updater.js applyUpdate → upgradeWithBrew()  (사용자가 알림·메뉴·화면에서 누르면)
 *       auto-updater.js checkForUpdates → fetchTapCaskVersion()  (tap 이 새 버전을 아는지 확인만)
 *       auto-updater.js applyUpdate → upgradeServerWithBrew()  (붙은 brew services 서버가 목표 버전보다 옛 버전일 때, 확인 창에서 고른 뒤)
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const CASK_TOKEN = 'spyglass-app';
export const CASK_FULL_NAME = `gmoon92/spyglass/${CASK_TOKEN}`;
/** 서버 formula — `brew services` 로 도는 서버(앱이 attach 만 하는 경우). */
export const FORMULA_FULL_NAME = 'gmoon92/spyglass/spyglass';
const UPGRADE_TIMEOUT_MS = 10 * 60 * 1000;
/**
 * 업그레이드 명령에만 주는 brew 자동 갱신 주기(초). brew 는 upgrade 전 `brew update` 를 마지막 갱신 뒤
 * HOMEBREW_AUTO_UPDATE_SECS(기본 86400 = 24시간)가 지나야 한다(Homebrew utils/auto-update.sh). spyglass tap 은
 * git tap 이라 그때만 새 버전을 알게 되므로, 기본값이면 릴리스 뒤 하루 가까이 upgrade 가 no-op 이다.
 * 사용자 설정이 아니라 이 명령 한 번에만 주는 값이다(사용자의 brew 설정 파일은 바꾸지 않는다).
 */
export const TAP_AUTO_UPDATE_SECS = 300;

/** Apple Silicon(/opt/homebrew) → Intel(/usr/local) 순서로 brew 를 찾는다. 없으면 null. */
export function findBrew(candidates = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew']) {
  return candidates.find((p) => existsSync(p)) ?? null;
}

/** brew 경로에서 Caskroom 을 계산해 이 앱의 cask 설치 흔적이 있는지 본다. */
export function isBrewInstall(brew = findBrew()) {
  if (!brew) return false;
  const prefix = path.resolve(path.dirname(brew), '..');
  return existsSync(path.join(prefix, 'Caskroom', CASK_TOKEN));
}

/**
 * `brew upgrade --cask` 실행. 실패해도 throw 하지 않고 결과로 돌려준다.
 * @returns {Promise<{ ok: boolean, output: string }>}
 */
export function upgradeWithBrew(brew = findBrew(), opts = {}) {
  return runBrew(brew, ['upgrade', '--cask', CASK_FULL_NAME], { ...opts, refreshTap: true });
}

/**
 * tap 이 아는 이 앱의 새 버전 — `brew outdated --cask --json=v2` (설치·재시작 없음, 확인만).
 * tap 을 새로 받아(TAP_AUTO_UPDATE_SECS) 설치판보다 새 버전이 있으면 그 버전, 없으면 null.
 * 성공은 종료 코드가 아니라 목록을 받았는지로 본다. brew 는 이름을 주고 물으면 새 버전이 있을 때 1 로 끝난다.
 * @returns {Promise<{ ok: boolean, version: string | null }>}
 */
export async function fetchTapCaskVersion(brew = findBrew(), opts = {}) {
  const { stdout } = await runBrew(brew, ['outdated', '--cask', '--json=v2', CASK_FULL_NAME], { ...opts, refreshTap: true });
  try {
    // 자동 갱신 안내 등이 앞에 섞일 수 있어 첫 '{' 부터 읽는다. 경고는 stderr 로 오므로 stdout 만 본다.
    const json = JSON.parse(stdout.slice(stdout.indexOf('{')));
    const casks = Array.isArray(json?.casks) ? json.casks : null;
    if (!casks) return { ok: false, version: null };
    const hit = casks.find((c) => typeof c?.name === 'string' && (c.name === CASK_TOKEN || c.name.endsWith(`/${CASK_TOKEN}`)));
    return { ok: true, version: typeof hit?.current_version === 'string' ? hit.current_version : null };
  } catch {
    return { ok: false, version: null };
  }
}

/**
 * `brew services` 로 도는 서버를 앱과 같은 버전으로: `brew upgrade` 후 `brew services restart`.
 * 이미 최신이면 upgrade 는 아무것도 하지 않고 restart 만 한다.
 * @returns {Promise<{ ok: boolean, output: string }>}
 */
export async function upgradeServerWithBrew(brew = findBrew(), opts = {}) {
  const up = await runBrew(brew, ['upgrade', FORMULA_FULL_NAME], { ...opts, refreshTap: true });
  if (!up.ok) return up;
  const re = await runBrew(brew, ['services', 'restart', 'spyglass'], opts);
  return { ok: re.ok, output: `${up.output}\n${re.output}`.trim() };
}

/**
 * brew 실행 공통부 — 실패해도 throw 하지 않고 결과로 돌려준다.
 * @param {{ refreshTap?: boolean, execFileImpl?: typeof execFile }} [opts] refreshTap 이면 tap 을 새로 받게 한다(TAP_AUTO_UPDATE_SECS).
 *   execFileImpl 은 테스트용(brew 를 실제로 실행하지 않는다).
 */
function runBrew(brew, args, opts = {}) {
  // output 은 brew 원문 출력 자리라(대화상자 detail 에 그대로 붙는다) 셸 오류처럼 영어로 둔다.
  if (!brew) return Promise.resolve({ ok: false, output: 'brew: command not found', stdout: '' });
  const run = opts.execFileImpl ?? execFile;
  return new Promise((resolve) => {
    run(
      brew,
      args,
      {
        timeout: UPGRADE_TIMEOUT_MS,
        maxBuffer: 4 * 1024 * 1024,
        // 대화형 질문·색상 코드 없이 실행. PATH 는 brew 가 내부 도구(curl 등)를 찾을 수 있게 보강.
        env: { ...process.env, HOMEBREW_NO_ENV_HINTS: '1', HOMEBREW_NO_COLOR: '1', NONINTERACTIVE: '1',
          ...(opts.refreshTap ? { HOMEBREW_AUTO_UPDATE_SECS: String(TAP_AUTO_UPDATE_SECS) } : {}),
          PATH: `${path.dirname(brew)}:/usr/bin:/bin:/usr/sbin:/sbin:${process.env.PATH ?? ''}` },
      },
      (err, stdout, stderr) => {
        const output = `${stdout ?? ''}${stderr ?? ''}`.trim();
        resolve({ ok: !err, output: output || (err ? String(err.message) : ''), stdout: String(stdout ?? '') });
      },
    );
  });
}
