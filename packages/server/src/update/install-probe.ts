/**
 * update/install-probe.ts — 디스크에 설치된 버전과 tap 이 아는 버전을 알아낸다(판정 입력, update/decide.ts).
 *
 * brew 설치 버전(M3): 단일 실행 파일은 버전이 실행 파일에 들어 있어(SPYGLASS_APP_VERSION) 터미널에서 `brew upgrade` 해도
 *   실행 중 프로세스는 새 버전을 모른다. 서비스 정의는 `opt/spyglass` 링크를 쓰므로 그 링크가 가리키는 keg
 *   (`Cellar/spyglass/<버전>`)가 "다시 시작하면 뜰 버전" 이다.
 * tap 버전(M7): 릴리스는 tap 갱신 뒤에 공개되지만(release.yml 초안 → tap → 공개), 수동 릴리스·실패한 tap 갱신에서는
 *   어긋날 수 있다. 로컬 tap 사본은 `brew update` 전까지 옛 값이라 쓰지 않고, tap 저장소의 Formula·Cask 를 직접 읽는다.
 */
import { existsSync, readlinkSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import type { UpdateChannel } from '../runtime/install-layout';

const TAP_RAW = 'https://raw.githubusercontent.com/gmoon92/homebrew-spyglass/HEAD';
const FETCH_TIMEOUT_MS = 10_000;
const BREW_CANDIDATES = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew'];

/**
 * Homebrew 접두사 — 실행 파일이 `<prefix>/Cellar/spyglass/<v>/…` 에 있으면 거기서, 아니면 brew 가 있는 곳.
 * brew services 는 PATH 만 주고 HOMEBREW_PREFIX 를 주지 않아 환경변수에 기대지 않는다.
 */
export function homebrewPrefix(execPath: string = process.execPath, candidates: string[] = BREW_CANDIDATES): string | null {
  const i = execPath.indexOf('/Cellar/spyglass/');
  if (i > 0) return execPath.slice(0, i);
  const brew = candidates.find((p) => existsSync(p));
  return brew ? resolve(dirname(brew), '..') : null;
}

/** `<prefix>/opt/spyglass` 가 가리키는 keg 의 버전('4.16.2', revision `_1` 은 뗀다). 없으면 null. */
export function brewKegVersion(prefix: string | null = homebrewPrefix()): string | null {
  if (!prefix) return null;
  try {
    const v = basename(readlinkSync(`${prefix}/opt/spyglass`)).replace(/_\d+$/, '');
    return /^\d+\.\d+\.\d+$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** Formula·Cask 본문의 `version "x.y.z"`. */
export function parseTapVersion(body: string): string | null {
  const m = /^\s*version\s+"(\d+\.\d+\.\d+)"/m.exec(body);
  return m ? m[1] : null;
}

/**
 * tap 저장소가 아는 버전 — brew: Formula/spyglass.rb, packaged: Casks/spyglass-app.rb. git 이거나 실패하면 null(막지 않음).
 * @param fetchImpl 테스트용
 */
export async function fetchTapVersion(channel: UpdateChannel, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (channel === 'git') return null;
  const file = channel === 'brew' ? 'Formula/spyglass.rb' : 'Casks/spyglass-app.rb';
  try {
    const res = await fetchImpl(`${TAP_RAW}/${file}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return null;
    return parseTapVersion(await res.text());
  } catch {
    return null;
  }
}
