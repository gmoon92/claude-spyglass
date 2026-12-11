/**
 * app-bundle-watch — 앱이 띄운 서버가 자기 앱 번들이 지워지면 스스로 내려간다(5.1 C2, dev-plan-417 0-3 R1).
 *
 * 왜: 앱은 보기 전용이라 앱이 띄운 서버도 앱 종료와 무관하게 돈다(5.0.2). 그래서 cask 로 앱을 지워도 서버가 고아로 남았다.
 *   cask uninstall 스탠자(quit·signal)는 upgrade 때도 돌아 세션이 끊기므로 쓰지 않는다(개발 대장 결정).
 *
 * 책임:
 *  - createAppBundleWatch: 순수 판정 — check(now) 마다 번들이 있는지 보고, 없음이 APP_BUNDLE_GRACE_MS 이상 이어지면 onGone 한 번.
 *    중간에 번들이 다시 보이면 유예를 처음부터 다시 잰다(업그레이드는 같은 자리에 수 초 안에 새 판이 생긴다).
 *  - startAppBundleWatch: SPYGLASS_APP_BUNDLE(데스크톱 앱이 띄울 때만 주입하는 내부 값, 사용자 설정 키 아님 — 설정 레지스트리
 *    가드 settings-registry.test.ts NOT_SETTINGS 에 SPYGLASS_HOOKS_ROOT 와 같이 올라 있다)이 있을 때만
 *    주기 확인을 시작한다. brew·CLI·개발 서버는 이 값이 없어 지켜보지 않는다.
 *  - 앱을 다른 폴더로 옮겨도 옛 경로가 사라진 것으로 보여 120초 뒤 내려간다 — 받아들인 동작(기획 승인). 옮긴 앱을 다시 열면
 *    번들 경로가 달라 앱이 이 서버를 교체하거나(살아 있으면), 새로 띄운다(desktop server-version.js decideServerAction).
 *
 * 호출 흐름: lifecycle.startServer → startAppBundleWatch(process.env, { onGone: SIGTERM 자기 자신 })
 *            → [120초 없음] daemon.gracefulShutdown 과 같은 닫기 순서. lifecycle.stopServer 가 확인을 멈춘다.
 */

import { existsSync, realpathSync } from 'node:fs';

/** 번들이 사라진 채 이만큼 지나면 내려간다 — 업그레이드(지우고 새 판 놓기)는 수 초라 넉넉히. */
export const APP_BUNDLE_GRACE_MS = 120_000;
/** 확인 주기 — 유예보다 충분히 짧게. */
export const APP_BUNDLE_CHECK_MS = 15_000;

/**
 * 지켜볼(기록할) 번들 경로 — SPYGLASS_APP_BUNDLE 을 realpath 로 정규화(실패하면 원래 문자열). 없거나 macOS App Translocation
 * 임시 경로(`/AppTranslocation/`)면 null: 그 경로는 앱을 끄면 마운트가 풀려 사라진 것으로 보이고 실행마다 바뀐다(앱 종료에
 * 서버가 내려가면 5.0.2 의 "앱을 꺼도 서버 유지" 가 깨진다). 데스크톱 앱도 그 경우 주입하지 않지만 옛 앱 대비로 한 번 더 거른다.
 */
export function watchedBundlePath(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.SPYGLASS_APP_BUNDLE;
  if (!raw) return null;
  let p = raw;
  try { p = realpathSync(raw); } catch { /* 이미 없음·읽기 실패 — 원래 문자열 */ }
  return p.includes('/AppTranslocation/') ? null : p;
}

export interface AppBundleWatch {
  /** 지금 시각으로 한 번 확인한다. 내려가야 하면(처음 한 번만) onGone 을 부르고 true. */
  check(now: number): boolean;
}

export function createAppBundleWatch(opts: {
  bundlePath: string;
  onGone: () => void;
  graceMs?: number;
  exists?: (path: string) => boolean;
}): AppBundleWatch {
  const graceMs = opts.graceMs ?? APP_BUNDLE_GRACE_MS;
  const exists = opts.exists ?? existsSync;
  let missingSince: number | null = null;
  let fired = false;
  return {
    check(now) {
      if (fired) return false;
      if (exists(opts.bundlePath)) { missingSince = null; return false; }
      if (missingSince === null) { missingSince = now; return false; }
      if (now - missingSince < graceMs) return false;
      fired = true;
      opts.onGone();
      return true;
    },
  };
}

/**
 * 앱이 띄운 서버만 번들 확인을 시작한다.
 * @returns 멈추는 함수, 지켜볼 번들이 없으면(brew·CLI·개발 서버) null
 */
export function startAppBundleWatch(
  env: Record<string, string | undefined> = process.env,
  opts: { onGone: (bundlePath: string) => void; intervalMs?: number; graceMs?: number },
): (() => void) | null {
  const bundlePath = watchedBundlePath(env);
  if (!bundlePath) return null;
  const watch = createAppBundleWatch({ bundlePath, onGone: () => opts.onGone(bundlePath), graceMs: opts.graceMs });
  const timer = setInterval(() => watch.check(Date.now()), opts.intervalMs ?? APP_BUNDLE_CHECK_MS);
  // 확인 타이머 하나 때문에 프로세스가 끝나지 못하는 일이 없게(서버 listen 이 프로세스를 붙잡는다).
  timer.unref?.();
  return () => clearInterval(timer);
}
