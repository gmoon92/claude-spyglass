/**
 * server-version.js — 앱이 붙은 서버가 앱과 같은 버전인지 보고, 다르면 무엇을 할지 정한다.
 *
 * 왜: 앱만 업데이트되고 이미 떠 있던 서버가 옛 버전으로 남으면(앱이 attach 만 한 경우) 화면·수집 기능이 어긋난다.
 *   서버를 누가 돌리느냐(/api/version 의 updateChannel)로 처리를 나눈다:
 *     packaged — 앱 번들 서버(옛 앱이 띄우고 남은 것) → 멈추고 새 번들 서버를 띄운다(replace)
 *     brew     — `brew services` 로 도는 서버 → 알리고, 사용자가 누르면 brew upgrade + services restart(brew)
 *     git/기타 — 개발 서버(bun run dev) → 건드리지 않는다(leave). 개발자가 직접 재시작한다.
 *
 * 책임:
 *   - fetchServerVersion: GET /api/version → { version, channel }
 *   - decideServerAction: 순수 함수(테스트 대상) — 버전·채널·번들 경로로 'ok' | 'replace' | 'brew' | 'leave'
 *     5.1 C2: 앱 번들 서버가 다른 번들 경로에서 떴으면(앱을 옮김) 같은 버전이어도 replace — 옛 경로를 지켜보는 서버는
 *     번들이 사라진 채 120초면 스스로 내려가므로(server app-bundle-watch.ts) 붙으면 기록이 끊긴다.
 *   - appBundlePath: Resources 경로 → 앱 번들 경로(…/X.app)
 *   - readServerBundle: run/server.json 의 appBundle(앱이 띄운 서버가 띄울 때의 번들 경로)
 *   - stopBundledServer: run/server.json 의 pid 가 **앱 번들 서버 바이너리**일 때만 SIGTERM → 포트가 풀릴 때까지 대기
 *
 * 호출 흐름: server-process.ensureServer → (attach 직후) fetchServerVersion → decideServerAction → [replace] stopBundledServer
 *            main.js → (attached) auto-updater.setBrewServer — brew 서버가 옛 버전이면 앱 업데이트 제안 하나에 합친다
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const FETCH_TIMEOUT_MS = 2000;
const STOP_WAIT_MS = 10_000;

/** @returns {Promise<{ version: string, channel: string } | null>} */
export async function fetchServerVersion(host, port) {
  try {
    const res = await fetch(`http://${host}:${port}/api/version`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return null;
    const body = await res.json();
    const d = body?.data ?? body;
    if (typeof d?.currentVersion !== 'string') return null;
    return { version: d.currentVersion.replace(/^v/, ''), channel: d.updateChannel ?? 'git' };
  } catch {
    return null;
  }
}

/**
 * @param {{ server: { version: string, channel: string } | null, appVersion: string, serverBundle?: string | null, appBundle?: string | null }} p
 * @returns {'ok' | 'replace' | 'brew' | 'leave'}
 */
export function decideServerAction({ server, appVersion, serverBundle = null, appBundle = null }) {
  if (!server) return 'leave';                       // 버전을 모르면 건드리지 않는다
  // 앱을 옮김 — 앱 번들 서버만. 서버가 번들 경로를 모르면(옛 서버) 버전만 본다.
  //   App Translocation 임시 경로는 실행마다 바뀌어 비교하지 않는다(같은 버전을 매번 교체해 끊기지 않게).
  if (server.channel === 'packaged' && serverBundle && appBundle && !isTranslocated(serverBundle) && !isTranslocated(appBundle)
    && canonical(serverBundle) !== canonical(appBundle)) return 'replace';
  if (server.version === appVersion) return 'ok';
  if (server.channel === 'packaged') return 'replace';
  if (server.channel === 'brew') return 'brew';
  return 'leave';                                    // git(개발 서버) 등
}

/**
 * macOS App Translocation(Gatekeeper 경로 무작위화) — 격리 표시가 붙은 채 Finder 로 옮기지 않은 앱은 실행마다
 * `…/AppTranslocation/<UUID>/d/X.app` 읽기 전용 임시 경로에서 돈다. 앱을 끄면 마운트가 풀려 번들이 "사라진" 것으로 보이고,
 * 실행마다 경로가 바뀐다 — 그래서 이 경로는 감시·기록·비교하지 않는다(그 경우만 5.0.2 동작: 앱을 지워도 서버가 남음).
 */
export function isTranslocated(p) {
  return typeof p === 'string' && p.includes('/AppTranslocation/');
}

/** 경로 정규화 — /Applications 심볼릭 링크·대소문자 차이로 같은 번들을 다르게 보지 않게 realpath. 실패하면 원래 문자열. */
function canonical(p) {
  try { return realpathSync(p); } catch { return p; }
}

/** 앱 번들 경로 — `…/X.app/Contents/Resources` 에서 두 단계 위(realpath). App Translocation 임시 경로면 null. */
export function appBundlePath(resourcesPath) {
  const bundle = canonical(path.resolve(resourcesPath, '..', '..'));
  return isTranslocated(bundle) ? null : bundle;
}

/** run/server.json 의 appBundle — 앱이 띄운 서버만 적는다(server runtime-info.ts). 없거나 못 읽으면 null. */
export function readServerBundle(runtimeFile) {
  try {
    const v = JSON.parse(readFileSync(runtimeFile, 'utf8')).appBundle;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}

/** 프로세스 명령줄 — 앱 번들 서버인지 확인용. 실패하면 ''. */
function commandOf(pid) {
  try { return execFileSync('/bin/ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).trim(); } catch { return ''; }
}

/**
 * run/server.json 의 서버가 앱 번들 서버(`*.app/Contents/Resources/bin/spyglass-server`)면 멈춘다.
 * 다른 프로세스면(개발 서버·brew 서버) 절대 멈추지 않고 false.
 * @param {string} runtimeFile run/server.json 경로
 * @param {(host: string, port: number) => Promise<boolean>} probe 서버가 아직 응답하는지
 */
export async function stopBundledServer(runtimeFile, host, port, probe) {
  let pid;
  try { pid = JSON.parse(readFileSync(runtimeFile, 'utf8')).pid; } catch { return false; }
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (!/\.app\/Contents\/Resources\/bin\/spyglass-server(\s|$)/.test(commandOf(pid))) return false;

  try { process.kill(pid, 'SIGTERM'); } catch { return false; }
  const deadline = Date.now() + STOP_WAIT_MS;
  while (Date.now() < deadline) {
    if (!(await probe(host, port))) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  try { process.kill(pid, 'SIGKILL'); } catch { /* 이미 종료 */ }
  await new Promise((r) => setTimeout(r, 500));
  return !(await probe(host, port));
}
