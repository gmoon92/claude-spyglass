/**
 * 운영 폴더 보호 — 운영 서버가 아닌 코드가 실제 홈의 ~/.spyglass 를 쓰기로 열지 못하게 한다.
 *
 * 왜: 경로를 주지 않은 코드는 모두 ~/.spyglass 로 간다. 병합 전 브랜치의 마이그레이션이 운영 DB 에 두 번 적용됐다
 *   (2026-12-07 테스트, 2026-12-27 워크트리에서 직접 돌린 스크립트). HOME 을 바꾸는 테스트 preload 는 bunfig 가 있는
 *   폴더의 bun test 에만 걸리므로, 여는 쪽에서 한 번 더 막는다.
 *
 * 쓸 수 있는 코드: main 체크아웃(.git 이 폴더)과 컴파일한 앱. 그 밖(워크트리는 .git 이 파일, 복사본은 없음)은 거부한다.
 *   테스트 프로세스(NODE_ENV=test)는 main 체크아웃에서도 거부한다. 일부러 열려면 SPYGLASS_TEST_REAL_HOME=1.
 * 서버가 이것 때문에 못 뜨면 안 되므로, 알 수 없을 때(.git 을 읽지 못함, 실제 홈을 모름)는 막지 않는다.
 * HOME 을 바꾼 샌드박스·Docker(HOME=/data)는 실제 홈이 아니라 해당하지 않는다. 읽기 전용으로 여는 것은 검사하지 않는다.
 *
 * 외부 노출: liveDataRefusal(까닭 또는 null), assertLiveDataAllowed(거부면 던짐)
 * 호출자: connection(SpyglassDatabase), migrator(실패 로그), storage-graph runtime/paths(그래프 폴더),
 *   server runtime/daemon(떠 있는 서버를 내리기 전), server runtime/maintenance(매일 정리), scripts/delete-old-data.ts
 */
import { realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { realUserHome } from './real-home';

interface GuardDeps {
  env?: Record<string, string | undefined>;
  /** 실행한 파일(Bun.main). */
  main?: string;
  home?: () => string | null;
}

/** 컴파일한 단일 실행 파일 안의 가상 경로. */
const COMPILED_DIR = /^(\/\$bunfs|[A-Za-z]:[\\/]~BUN)/;
/** 서버를 직접 띄운 프로세스 — 셸에 NODE_ENV=test 가 남아 있어도 테스트가 아니다. */
const SERVER_MAIN = /[\\/]packages[\\/]server[\\/]src[\\/]index\.ts$/;

/**
 * path 를 쓰기로 열면 안 되는 까닭. 열어도 되면 null.
 * @param codeDir 부르는 코드의 폴더(import.meta.dir) — `<루트>/packages/…` 에서 루트를 찾는다.
 */
export function liveDataRefusal(path: string, codeDir: string, deps: GuardDeps = {}): string | null {
  const { env = process.env, main = Bun.main, home = realUserHome } = deps;
  if (COMPILED_DIR.test(codeDir)) return null;
  const isTest = env.NODE_ENV === 'test' && !SERVER_MAIN.test(main);
  if (isTest ? env.SPYGLASS_TEST_REAL_HOME === '1' : isMainCheckout(codeDir)) return null;

  const userHome = home();
  if (userHome === null || !isInside(realPathOf(path), realPathOf(join(userHome, '.spyglass')))) return null;
  const isolate = 'with HOME set to a temporary folder (and SPYGLASS_HOME and SPYGLASS_DB_PATH, if set).';
  return `Refusing to write to ${path}: it is the live spyglass data, and this ` + (isTest
    ? `is a test process. Run it ${isolate} To use the live data on purpose, set SPYGLASS_TEST_REAL_HOME=1.`
    : `code (${codeDir}) is not the main checkout or the packaged app. ` +
      `To run spyglass for real, use a git clone (not a worktree or a ZIP download) or install the app. For development, run it ${isolate}`);
}

export function assertLiveDataAllowed(path: string, codeDir: string): void {
  const refusal = liveDataRefusal(path, codeDir);
  if (refusal) throw new Error(refusal);
}

function isMainCheckout(codeDir: string): boolean {
  const packages = codeDir.replaceAll('\\', '/').lastIndexOf('/packages/');
  if (packages < 0) return false;
  try {
    return statSync(join(codeDir.slice(0, packages), '.git')).isDirectory();
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    return code !== 'ENOENT' && code !== 'ENOTDIR';
  }
}

/** 링크를 푼 절대 경로. 아직 없는 파일은 있는 상위 폴더까지만 푼다. */
function realPathOf(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync.native(absolute);
  } catch {
    const parent = dirname(absolute);
    return parent === absolute ? absolute : join(realPathOf(parent), basename(absolute));
  }
}

function isInside(path: string, dir: string): boolean {
  const rest = relative(dir, path);
  return rest === '' || (!rest.startsWith('..') && !isAbsolute(rest));
}
