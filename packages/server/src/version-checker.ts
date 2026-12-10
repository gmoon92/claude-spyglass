/**
 * 버전 체커 — 로컬 package.json 버전과 GitHub 최신 태그를 비교.
 *
 * 변경 이유: 캐싱 정책·갱신 주기·비교 로직 변경 시 한 곳만 수정.
 *
 * 최신 태그 출처: `HEAD github.com/<repo>/releases/latest` 의 302 Location(`/releases/tag/vX.Y.Z`)을 먼저 본다.
 *   REST API(api.github.com)는 비인증 시간당 60회를 서버·데스크톱이 나눠 써서 바닥나면 403 이 이어졌다
 *   (2026-12-09 실측: x-ratelimit-remaining 0). HEAD 는 한도 헤더가 없다. HEAD 가 실패할 때만 REST 로 폴백.
 * 확인 시점: 주기(15분) + 화면을 열 때 재확인 요청(GET /api/version?recheck=1). 둘을 합쳐 최소 간격 5분 —
 *   requestCheck 하나로 모은다.
 */

import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { logVerbose } from '@spyglass/storage';
import { config } from '@spyglass/types';
import { resolveUpdateChannel } from './runtime/install-layout';
import { fetchTapVersion } from './update/install-probe';

const REPO_OWNER = 'gmoon92';
const REPO_NAME = 'claude-spyglass';
/** REST 폴백 — 최신 릴리스(tag_name). HEAD 경로와 같은 의미. */
const GITHUB_RELEASES_LATEST_API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
/** 최신 릴리스 페이지 — HEAD 하면 302 Location 이 최신 태그 페이지를 가리킨다(한도 헤더 없음). */
const RELEASES_LATEST_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
/** Location 에서 태그 추출 — `/releases/tag/v4.13.0` → 'v4.13.0'. */
const RELEASE_TAG_IN_LOCATION = /\/releases\/tag\/(v?\d+\.\d+\.\d+)\/?$/;
/** 한 번의 GitHub 요청 제한 시간 — 응답이 없을 때 확인이 진행 중으로 계속 남지 않게. */
const FETCH_TIMEOUT_MS = 10_000;

/**
 * 확인 주기(ms) — 15분. 사용자 설정이 아니라 내부 상수다(2026-12-08 결정: 새 사용자 설정 키를 늘리지 않는다).
 */
const CHECK_INTERVAL_MS = 15 * 60 * 1000;
/**
 * 확인 최소 간격(ms) — 5분. 주기와 화면 재확인 요청을 합쳐 이보다 자주 GitHub 를 부르지 않는다.
 * 실패한 시도도 센다 — 한도 소진·오프라인 때 화면을 열 때마다 다시 두드리지 않게.
 */
const MIN_CHECK_GAP_MS = 5 * 60 * 1000;
/**
 * 사용자가 [다시 확인] 을 눌렀을 때의 최소 간격(ms) — 30초. "확인 실패" 를 보고 누른 사람에게 5분을 기다리게 하지 않되,
 * 연타로 GitHub 한도(비인증 시간당 60회)를 쓰지 않게 한다. GET /api/version?recheck=now.
 */
export const USER_RECHECK_GAP_MS = 30 * 1000;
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
  /** brew·packaged: tap 저장소가 아는 버전(update/install-probe). git·모름이면 null — 업데이트를 막지 않는다. */
  tapVersion: string | null;
}

let cache: VersionCache | null = null;
/** 기동 시점 버전 — 처음 읽을 때 한 번 고정한다(getRunningVersion). */
let runningVersion: string | null = null;
let checkTimer: ReturnType<typeof setInterval> | null = null;
/** 마지막으로 조회를 *시작한* 시각(성공·실패 무관). MIN_CHECK_GAP_MS 판정용. */
let lastAttemptAt: number | null = null;
/** 진행 중인 조회 — 연달아 요청해도 한 번만 부르게 함께 쓴다. */
let inflight: Promise<void> | null = null;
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
  lastAttemptAt = null;
  inflight = null;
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
 * 최신 태그 조회 — HEAD releases/latest 의 Location 을 먼저, 실패하면 REST API.
 * 둘 다 실패하면 failed=true. 경고는 장애가 시작될 때 한 줄만(reportFetchFailure).
 */
async function fetchLatestTag(): Promise<LatestTagResult> {
  const tag = await fetchLatestReleaseTag();
  if (tag) {
    reportFetchRecovered();
    return { failed: false, tag };
  }
  return fetchLatestTagFromApi();
}

/**
 * `HEAD releases/latest` → 302 Location 의 태그. 리다이렉트를 따라가지 않는다(redirect: 'manual') —
 * 따라가면 태그 페이지 HTML 을 받아 Location 을 잃는다. 태그를 못 읽으면 null(호출처가 REST 로 폴백).
 */
async function fetchLatestReleaseTag(): Promise<string | null> {
  try {
    const res = await fetch(RELEASES_LATEST_URL, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const location = res.headers.get('location') ?? '';
    const m = RELEASE_TAG_IN_LOCATION.exec(location);
    if (m) return m[1];
    logVerbose(`[VersionChecker] releases/latest gave no tag (HTTP ${res.status}) — falling back to REST API`);
    return null;
  } catch (err) {
    logVerbose(`[VersionChecker] releases/latest failed (${shortReason(err)}) — falling back to REST API`);
    return null;
  }
}

/**
 * GitHub REST API(비인증, 시간당 60회) `releases/latest` 의 tag_name. HEAD 가 실패할 때만 쓴다.
 * HEAD 경로와 같은 "최신 릴리스" 의미 — 태그만 있고 릴리스가 없는 것(빌드 중 등)은 최신으로 보지 않는다.
 * 404 는 릴리스가 하나도 없다는 뜻이라 확인 성공(태그 없음)으로 본다.
 */
async function fetchLatestTagFromApi(): Promise<LatestTagResult> {
  try {
    const res = await fetch(GITHUB_RELEASES_LATEST_API_URL, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (res.status === 404) {
      reportFetchRecovered();
      return { failed: false, tag: null };
    }
    if (!res.ok) {
      reportFetchFailure(`HTTP ${res.status}`);
      return { failed: true, tag: null };
    }
    reportFetchRecovered();
    const body = await res.json() as { tag_name?: unknown } | null;
    const name = typeof body?.tag_name === 'string' ? body.tag_name.trim() : '';
    return { failed: false, tag: /^v?\d+\.\d+\.\d+$/.test(name) ? name : null };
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
  tapVersion: string | null = cache?.tapVersion ?? null,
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
    tapVersion,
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
  // tap 버전은 최신 태그와 같은 주기로 함께 본다(M7 판정). 실패하면 마지막으로 알던 값.
  const [result, tap] = await Promise.all([fetchLatestTag(), fetchTapVersion(resolveUpdateChannel())]);
  // 조회가 실패하면 마지막으로 알던 최신 태그를 유지한다 — 오프라인 동안 업데이트 배지가 사라지지 않게.
  //   대신 checkStatus='failed' 로 "확인 실패" 를 알려, 화면이 최신이라고 단정하지 않게 한다.
  const latestTag = result.tag ?? cache?.latestTag ?? null;
  const lastCheckedAt = result.failed ? cache?.lastCheckedAt ?? null : Date.now();
  cache = buildCache(currentVersion, latestTag, result.failed ? 'failed' : 'ok', lastCheckedAt, tap ?? cache?.tapVersion ?? null);
  logVerbose(
    `[VersionChecker] current=${cache.currentVersion} latest=${cache.latestTag} updateAvailable=${cache.updateAvailable}`
  );
}

/**
 * 확인 요청 — 주기 타이머와 화면 재확인(GET /api/version?recheck=1)이 함께 쓰는 입구.
 *   - 진행 중이면 그 조회를 돌려준다(새로 부르지 않음).
 *   - 마지막 시도 후 minGapMs(기본 MIN_CHECK_GAP_MS, [다시 확인] 은 USER_RECHECK_GAP_MS) 가 안 지났으면 조회하지 않는다.
 * @returns 이번 요청으로 조회가 진행 중이면 true(새로 시작했거나 이미 진행 중), 간격 안이라 건너뛰었으면 false.
 */
export function requestCheck(minGapMs: number = MIN_CHECK_GAP_MS): Promise<boolean> {
  if (inflight) return inflight.then(() => true);
  const now = Date.now();
  if (lastAttemptAt !== null && now - lastAttemptAt < minGapMs) return Promise.resolve(false);
  lastAttemptAt = now;
  const run = check()
    .catch(() => {})
    .finally(() => {
      if (inflight === run) inflight = null;
    });
  inflight = run;
  return run.then(() => true);
}

/** 조회가 진행 중인지 — /api/version 이 화면에 "곧 새 값이 온다" 를 알릴 때 쓴다. */
export function isCheckInFlight(): boolean {
  return inflight !== null;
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
      tapVersion: null,
    };
  }
  return cache;
}

/**
 * 백그라운드 주기 체크를 시작한다.
 *   - 즉시 1회 + checkIntervalMs()(15분)마다 requestCheck — 화면 재확인과 합쳐 최소 간격 5분.
 */
export function startVersionCheckSchedule(): void {
  void requestCheck();

  checkTimer = setInterval(() => {
    void requestCheck();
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
