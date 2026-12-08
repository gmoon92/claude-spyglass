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
 * 호출: auto-updater.js checkForUpdates → isBrewInstall() → upgradeWithBrew()  (묻지 않고 뒤에서)
 *       auto-updater.js autoUpgradeServer → upgradeServerWithBrew()  (brew services 서버가 앱보다 옛 버전일 때)
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const CASK_TOKEN = 'spyglass-app';
export const CASK_FULL_NAME = `gmoon92/spyglass/${CASK_TOKEN}`;
/** 서버 formula — `brew services` 로 도는 서버(앱이 attach 만 하는 경우). */
export const FORMULA_FULL_NAME = 'gmoon92/spyglass/spyglass';
const UPGRADE_TIMEOUT_MS = 10 * 60 * 1000;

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
export function upgradeWithBrew(brew = findBrew()) {
  return runBrew(brew, ['upgrade', '--cask', CASK_FULL_NAME]);
}

/**
 * `brew services` 로 도는 서버를 앱과 같은 버전으로: `brew upgrade` 후 `brew services restart`.
 * 이미 최신이면 upgrade 는 아무것도 하지 않고 restart 만 한다.
 * @returns {Promise<{ ok: boolean, output: string }>}
 */
export async function upgradeServerWithBrew(brew = findBrew()) {
  const up = await runBrew(brew, ['upgrade', FORMULA_FULL_NAME]);
  if (!up.ok) return up;
  const re = await runBrew(brew, ['services', 'restart', 'spyglass']);
  return { ok: re.ok, output: `${up.output}\n${re.output}`.trim() };
}

/** brew 실행 공통부 — 실패해도 throw 하지 않고 결과로 돌려준다. */
function runBrew(brew, args) {
  if (!brew) return Promise.resolve({ ok: false, output: 'brew 를 찾지 못했습니다.' });
  return new Promise((resolve) => {
    execFile(
      brew,
      args,
      {
        timeout: UPGRADE_TIMEOUT_MS,
        maxBuffer: 4 * 1024 * 1024,
        // 대화형 질문·색상 코드 없이 실행. PATH 는 brew 가 내부 도구(curl 등)를 찾을 수 있게 보강.
        env: { ...process.env, HOMEBREW_NO_ENV_HINTS: '1', HOMEBREW_NO_COLOR: '1', NONINTERACTIVE: '1',
          PATH: `${path.dirname(brew)}:/usr/bin:/bin:/usr/sbin:/sbin:${process.env.PATH ?? ''}` },
      },
      (err, stdout, stderr) => {
        const output = `${stdout ?? ''}${stderr ?? ''}`.trim();
        resolve({ ok: !err, output: output || (err ? String(err.message) : '') });
      },
    );
  });
}
