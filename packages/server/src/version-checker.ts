/**
 * 버전 체커 — 로컬 package.json 버전과 GitHub 최신 태그를 비교.
 *
 * 변경 이유: 캐싱 정책·갱신 주기·비교 로직 변경 시 한 곳만 수정.
 */

import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { logVerbose } from '@spyglass/storage';
import { config } from '@spyglass/types';

const REPO_OWNER = 'gmoon92';
const REPO_NAME = 'claude-spyglass';
const GITHUB_TAGS_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/tags`;

/**
 * 확인 주기(ms) — 60분. 사용자 설정이 아니라 내부 상수다(2026-12-08 결정: 새 사용자 설정 키를 늘리지 않는다).
 * 데스크톱 앱(packages/desktop/src/main/auto-updater.js CHECK_INTERVAL_MS)도 같은 주기를 쓴다.
 */
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
function checkIntervalMs(): number {
  return CHECK_INTERVAL_MS;
}

/**
 * 최신 태그 확인 상태 — 화면이 "최신" 을 단정해도 되는지 판단하는 근거.
 *   - pending : 기동 후 아직 한 번도 조회하지 않음
 *   - ok      : 마지막 조회 성공(태그가 없어도 응답을 받았으면 성공)
 *   - failed  : 마지막 조회 실패(오프라인·HTTP 오류) — latestTag 는 마지막으로 알던 값일 수 있다
 */
export type VersionCheckStatus = 'pending' | 'ok' | 'failed';

export interface VersionCache {
  /** 디스크에 설치된 버전(package.json 을 매번 다시 읽음). git pull 직후에는 실행 중 버전보다 앞선다. */
  currentVersion: string;
  /** 이 서버 프로세스가 기동할 때 읽은 버전 — 실제로 돌고 있는 코드의 버전. */
  runningVersion: string;
  /** 설치 버전과 실행 중 버전이 다름 → 서버를 다시 시작해야 새 버전이 적용된다. */
  restartRequired: boolean;
  latestTag: string | null;
  updateAvailable: boolean;
  checkStatus: VersionCheckStatus;
  /** 마지막으로 조회에 *성공한* 시각(unix ms). 한 번도 성공하지 못했으면 null. */
  lastCheckedAt: number | null;
}

let cache: VersionCache | null = null;
/** 기동 시점 버전 — 처음 읽을 때 한 번 고정한다(getRunningVersion). */
let runningVersion: string | null = null;
let checkTimer: ReturnType<typeof setInterval> | null = null;
/** 진행 중인 조회 장애의 사유. null = 정상. 장애가 이어지는 동안 경고를 반복하지 않기 위한 상태. */
let failingReason: string | null = null;

/**
 * 조회 실패 보고 — 장애가 *시작될 때만* 경고 한 줄, 이어지는 동안은 verbose 로만.
 * 오프라인·슬립·사내망 차단처럼 몇 시간 이어지는 경우 1시간마다 스택 트레이스가 쌓이던 콘솔 잡음 방지.
 */
function reportFetchFailure(reason: string): void {
  if (failingReason === null) {
    console.warn(`[VersionChecker] latest tag check failed (${reason}) — retrying every ${checkIntervalMs() / 60_000}m, repeats hidden until it recovers`);
  } else {
    logVerbose(`[VersionChecker] latest tag check still failing (${reason})`);
  }
  failingReason = reason;
}

function reportFetchRecovered(): void {
  if (failingReason !== null) logVerbose('[VersionChecker] latest tag check recovered');
  failingReason = null;
}

/** 오류 객체를 한 줄 사유로 — 스택은 남기지 않는다. */
function shortReason(err: unknown): string {
  const e = err as { code?: unknown; message?: unknown } | null;
  if (e && typeof e.code === 'string' && e.code) return e.code;
  if (e && typeof e.message === 'string') return e.message.split('\n', 1)[0].slice(0, 120);
  return String(err).slice(0, 120);
}

/** 테스트 전용 — 모듈 상태 초기화. */
export function resetVersionCheckerForTests(): void {
  cache = null;
  failingReason = null;
  runningVersion = null;
}

/**
 * package.json 경로를 서버 실행 위치에 관계없이 찾는다.
 *   __dirname = .../packages/server/src
 *   package.json = 프로젝트 루트
 */
function findPackageJsonPath(): string {
  // __dirname 기준으로 프로젝트 루트의 package.json 찾기
  const fromSrc = join(dirname(__dirname), '..', '..', 'package.json');
  return fromSrc;
}

/**
 * 로컬 package.json에서 버전을 읽는다.
 */
function readCurrentVersion(): string {
  // 데스크톱 번들은 SPYGLASS_APP_VERSION(release.app-version)으로 앱 버전을 주입한다 — 번들 안 package.json 은
  //   앱 버전과 다를 수 있고, 데스크톱(server-version.js decideServerAction)이 /api/version 의 currentVersion 으로
  //   "서버가 앱과 같은 버전인가" 를 판단하므로 주입값이 있으면 그것이 기준이다.
  const appVersion = config.release.appVersion;
  if (appVersion && appVersion.trim()) return appVersion.trim();
  const path = findPackageJsonPath();
  const raw = readFileSync(path, 'utf-8');
  const pkg = JSON.parse(raw);
  return pkg.version ?? '0.0.0';
}

/**
 * 실행 중 버전 — 처음 호출될 때 디스크 버전을 읽어 고정한다.
 * 서버 기동 직후 startVersionCheckSchedule → check() 가 처음 부르므로 기동 시점 버전이 된다.
 * 이후 git pull 로 package.json 이 바뀌어도 이 값은 바뀌지 않는다(같은 프로세스가 옛 코드를 돌리는 중).
 */
function getRunningVersion(): string {
  if (runningVersion === null) runningVersion = readCurrentVersion();
  return runningVersion;
}

/** 실행 중 버전과 설치 버전이 숫자로 다른가 — 'v' 접두 같은 표기 차이는 같은 버전으로 본다. */
export function isRestartRequired(running: string, installed: string): boolean {
  return running.replace(/[^0-9.]/g, '') !== installed.replace(/[^0-9.]/g, '');
}

/** 최신 태그 조회 결과 — failed 면 tag 는 null. 응답은 받았는데 semver 태그가 없으면 failed=false, tag=null. */
interface LatestTagResult {
  failed: boolean;
  tag: string | null;
}

/**
 * GitHub API(비인증)로 최신 태그를 조회한다.
 * 실패(네트워크·HTTP 오류)는 failed=true 로 돌려준다. 경고는 장애가 시작될 때 한 줄만(reportFetchFailure).
 */
async function fetchLatestTag(): Promise<LatestTagResult> {
  try {
    const res = await fetch(GITHUB_TAGS_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!res.ok) {
      reportFetchFailure(`HTTP ${res.status}`);
      return { failed: true, tag: null };
    }
    reportFetchRecovered();
    const tags = await res.json() as Array<{ name: string }>;
    if (!Array.isArray(tags) || tags.length === 0) return { failed: false, tag: null };
    const semverNames = tags
      .map(t => t.name)
      .filter(n => /^v?\d+\.\d+\.\d+$/.test(n));
    if (semverNames.length === 0) return { failed: false, tag: null };
    // isNewer(best, cur) === true 이면 cur이 더 큼.
    const tag = semverNames.reduce<string | null>(
      (best, cur) => (best === null || isNewer(best, cur)) ? cur : best,
      null
    );
    return { failed: false, tag };
  } catch (err) {
    reportFetchFailure(shortReason(err));
    return { failed: true, tag: null };
  }
}

/**
 * 버전 문자열에서 숫자와 점(.)만 추출해 정수 배열로 변환.
 *   - GitHub 태그 컨벤션: 'v1.0.0' (v prefix 의도적 유지)
 *   - npm/bun 컨벤션: '1.0.0' (v 없음)
 *   - prerelease/build metadata: 'v1.0.0-beta', '1.0.0+sha' 등도 안전 처리
 * 비교 시에만 정규화하고, 응답에 노출되는 원본 문자열은 그대로 보존한다.
 */
function parseVersion(v: string): number[] {
  const clean = v.replace(/[^0-9.]/g, '');
  return clean.split('.').filter(Boolean).map(Number);
}

/**
 * semver 기준으로 a < b 인지 비교. prerelease는 고려하지 않음.
 */
function isNewer(a: string, b: string): boolean {
  const av = parseVersion(a);
  const bv = parseVersion(b);
  for (let i = 0; i < Math.max(av.length, bv.length); i++) {
    const an = av[i] ?? 0;
    const bn = bv[i] ?? 0;
    if (an !== bn) return bn > an;
  }
  return false;
}

/**
 * 현재 버전과 최신 태그를 비교해 updateAvailable을 계산한다.
 *   1) 표시 문자열은 컨벤션 차이로 다를 수 있음('v1.0.0' vs '1.0.0').
 *      숫자/점만 남긴 정규화 문자열이 동일하면 즉시 false (빠른 경로).
 *   2) 그렇지 않으면 semver 비교(isNewer).
 */
function computeUpdateAvailable(current: string, latest: string | null): boolean {
  if (!latest) return false;
  const currentNum = current.replace(/[^0-9.]/g, '');
  const latestNum = latest.replace(/[^0-9.]/g, '');
  if (currentNum === latestNum) return false;
  return isNewer(current, latest);
}

/**
 * 캐시를 (재)구성한다. latestTag가 null이면 기존 캐시의 latestTag를 유지.
 * checkStatus·lastCheckedAt 은 호출처가 이번 조회 결과로 정한다(조회 없는 갱신은 이전 값 유지).
 */
function buildCache(
  currentVersion: string,
  latestTag: string | null,
  checkStatus: VersionCheckStatus,
  lastCheckedAt: number | null,
): VersionCache {
  const effectiveLatest = latestTag ?? cache?.latestTag ?? null;
  const running = getRunningVersion();
  return {
    currentVersion,
    runningVersion: running,
    restartRequired: isRestartRequired(running, currentVersion),
    latestTag: effectiveLatest,
    updateAvailable: computeUpdateAvailable(currentVersion, effectiveLatest),
    checkStatus,
    lastCheckedAt,
  };
}

/**
 * 버전 체크를 1회 실행한다.
 *   - GitHub API 호출 (silent fail)
 *   - 캐시 갱신
 *
 * 서버 시작 시와 setInterval 콜백에서 호출.
 */
export async function check(): Promise<void> {
  getRunningVersion(); // 첫 호출(기동 직후)에 실행 중 버전을 고정 — 아래 디스크 읽기보다 먼저.
  const currentVersion = readCurrentVersion();
  const result = await fetchLatestTag();
  // 조회가 실패하면 마지막으로 알던 최신 태그를 유지한다 — 오프라인 동안 업데이트 배지가 사라지지 않게.
  //   대신 checkStatus='failed' 로 "확인 실패" 를 알려, 화면이 최신이라고 단정하지 않게 한다.
  const latestTag = result.tag ?? cache?.latestTag ?? null;
  const lastCheckedAt = result.failed ? cache?.lastCheckedAt ?? null : Date.now();
  cache = buildCache(currentVersion, latestTag, result.failed ? 'failed' : 'ok', lastCheckedAt);
  logVerbose(
    `[VersionChecker] current=${cache.currentVersion} latest=${cache.latestTag} updateAvailable=${cache.updateAvailable}`
  );
}

/**
 * git pull 성공 후 package.json을 다시 읽어 캐시를 갱신한다.
 * 서버 재시작 없이도 배지가 사라질 수 있도록 currentVersion을 업데이트.
 */
export function refreshAfterUpdate(): void {
  const currentVersion = readCurrentVersion();
  cache = buildCache(currentVersion, cache?.latestTag ?? null, cache?.checkStatus ?? 'pending', cache?.lastCheckedAt ?? null);
  logVerbose(
    `[VersionChecker] Refreshed after update: current=${cache.currentVersion} updateAvailable=${cache.updateAvailable}`
  );
}

/**
 * 현재 캐시된 버전 정보를 반환한다.
 * 캐시가 없으면 기본값(최신 태그 null, 업데이트 불가, 확인 대기)을 반환.
 */
export function getVersionCache(): VersionCache {
  if (!cache) {
    const running = getRunningVersion();
    const currentVersion = readCurrentVersion();
    return {
      currentVersion,
      runningVersion: running,
      restartRequired: isRestartRequired(running, currentVersion),
      latestTag: null,
      updateAvailable: false,
      checkStatus: 'pending',
      lastCheckedAt: null,
    };
  }
  return cache;
}

/**
 * 백그라운드 주기 체크를 시작한다.
 *   - checkIntervalMs() 마다(기본 1시간) GitHub API 호출 (currentVersion 재읽기 포함)
 */
export function startVersionCheckSchedule(): void {
  // 즉시 1회 실행
  check().catch(() => {});

  checkTimer = setInterval(() => {
    check().catch(() => {});
  }, checkIntervalMs());
}

/**
 * 백그라운드 주기 체크를 중단한다.
 */
export function stopVersionCheckSchedule(): void {
  if (checkTimer) {
    clearInterval(checkTimer);
    checkTimer = null;
  }
}
