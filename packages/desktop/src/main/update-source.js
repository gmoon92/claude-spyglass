/**
 * update-source.js — 데스크톱 업데이트 확인의 출처(서버 /api/version)와 확인 간격 판단.
 *
 * 왜:
 *   앱이 GitHub REST API 를 직접 부르면 비인증 한도(시간당 60회)를 서버·웹과 나눠 써 403 으로 막힌다.
 *   최신 태그 확인은 서버 한 곳(version-checker)이 하고, 앱은 그 결과만 읽는다.
 *   앱이 attach 만 한 서버(brew services 등)여도 같은 /api/version 이라 값이 같다.
 *
 *   서버가 답하지 못할 때만(서버를 못 띄움·꺼짐·태그 모름) 앱이 GitHub 에 직접 묻는다(4.16.2) — 서버 문제를 새 버전이
 *   고쳤어도 앱이 알 길이 없었다. REST API 가 아니라 서버와 같은 `HEAD github.com/<repo>/releases/latest` 의 302
 *   Location 을 읽는다(REST 한도와 무관, server version-checker.ts fetchLatestReleaseTag 와 같은 규칙).
 *
 * 책임: 판단만 한다(electron 의존 없음 — 테스트 가능). 설치·알림·재시작은 auto-updater.js.
 *
 * 의존성: 서버 GET /api/version → { success, data: { latestTag, updateAvailable, checkStatus, ... } }
 *   updateAvailable 은 쓰지 않는다 — 서버 자신의 설치 버전과 비교한 값이라, 앱 버전과의 비교는 auto-updater 가 한다.
 *
 * 호출 흐름: auto-updater.checkForUpdates → fetchLatestRelease(fetchServerVersion → releaseFromVersion
 *              ↘ 서버가 답 못 하면 fetchGitHubLatestRelease) → (compareSemver · installViaBrew)
 *            메뉴 "Check for Updates…" 는 recheck — 서버에 재확인을 요청(?recheck=1)하고 checking 이면 한 번 더 받는다.
 *            auto-updater.startAutoUpdate → createCheckGate (창 포커스 확인의 최소 간격)
 */

/** spyglass 저장소 주소 — 릴리스 주소와 앱 메뉴 도움말 > spyglass GitHub 이 같이 쓴다(한 곳). */
export const REPO_URL = 'https://github.com/gmoon92/claude-spyglass';
const RELEASE_PAGE_BASE = `${REPO_URL}/releases/tag/`;
/** 그 버전의 GitHub 릴리스 페이지(바뀐 점). @param {string} version 'v' 없는 버전 */
export function releasePageUrl(version) {
  return `${RELEASE_PAGE_BASE}v${version}`;
}
/** 최신 릴리스 페이지 — HEAD 하면 302 Location 이 /releases/tag/vX.Y.Z 다. */
const RELEASES_LATEST_URL = `${REPO_URL}/releases/latest`;
/** Location 의 태그(server version-checker.ts RELEASE_TAG_IN_LOCATION 과 같다). */
const RELEASE_TAG_IN_LOCATION = /\/releases\/tag\/(v?\d+\.\d+\.\d+)\/?$/;
/** GitHub 직접 확인 시간 제한 — 서버(version-checker)와 같은 10초. */
const GITHUB_TIMEOUT_MS = 10_000;
/** 로컬 서버라 짧게 — 응답 못 하면 이번 확인은 건너뛴다. */
const FETCH_TIMEOUT_MS = 3000;
/** 창 포커스 때 확인하는 최소 간격. 사용자 설정 아님. */
export const FOCUS_MIN_INTERVAL_MS = 5 * 60 * 1000;
/**
 * 주기 확인 간격 — 서버 version-checker.ts CHECK_INTERVAL_MS 와 같은 15분. 로컬 서버를 읽을 뿐이라 GitHub 한도와 무관.
 * 사용자 설정 아님.
 */
export const CHECK_INTERVAL_MS = 15 * 60 * 1000;
/** 서버가 조회 중(checking)이라고 답했을 때 다시 받기까지의 대기 — 웹(version-check-controller)과 같은 3초. */
export const RECHECK_FOLLOWUP_MS = 3000;

/**
 * 서버 /api/version 의 data. 알 수 없으면(서버 주소 없음, 네트워크 오류, 시간 초과, 비정상 응답) null.
 * @param {string|null} origin 서버 origin (예: http://127.0.0.1:45277)
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, recheck?: boolean }} [opts]
 *   recheck: 서버에 최신 태그 재확인을 요청(?recheck=1). 서버가 최소 간격 5분을 지킨다.
 * @returns {Promise<object|null>}
 */
export async function fetchServerVersion(origin, opts = {}) {
  if (!origin) return null;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${origin}/api/version${opts.recheck ? '?recheck=1' : ''}`, { signal: controller.signal });
    if (!res.ok) return null;
    const body = await res.json();
    return body?.success === true && body.data && typeof body.data === 'object' ? body.data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 서버가 알고 있는 최신 릴리스. recheck 면 서버에 재확인을 요청하고, 응답이 checking(조회 중)이면
 * RECHECK_FOLLOWUP_MS 뒤 한 번만 더 받아 그 값을 쓴다(다시 받기가 실패하면 첫 응답). 반복하지 않는다.
 * @param {string|null} origin
 * @param {{ recheck?: boolean, fetchImpl?: typeof fetch, timeoutMs?: number, sleep?: (ms: number) => Promise<void> }} [opts]
 * @returns {Promise<{ tag_name: string, html_url: string, stale: boolean } | null>}
 */
export async function fetchLatestRelease(origin, opts = {}) {
  const { recheck = false, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ...fetchOpts } = opts;
  let data = await fetchServerVersion(origin, { ...fetchOpts, recheck });
  if (recheck && data?.checking === true) {
    await sleep(RECHECK_FOLLOWUP_MS);
    data = (await fetchServerVersion(origin, fetchOpts)) ?? data;
  }
  // 서버가 답하지 못하면(주소 없음·꺼짐·아직 태그 모름) GitHub 에 직접 묻는다 — 서버 없이도 새 버전을 알린다.
  return releaseFromVersion(data) ?? fetchGitHubLatestRelease({ fetchImpl: fetchOpts.fetchImpl });
}

/**
 * GitHub 에 직접 — `HEAD releases/latest` 의 302 Location 에서 태그를 읽는다. 리다이렉트는 따라가지 않는다
 * (redirect: 'manual' — 따라가면 태그 페이지 HTML 을 받아 Location 을 잃는다). 방금 확인한 값이라 stale=false.
 * 태그를 못 읽으면(네트워크 오류·시간 초과·이상한 Location) null.
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [opts]
 * @returns {Promise<{ tag_name: string, html_url: string, stale: boolean } | null>}
 */
export async function fetchGitHubLatestRelease(opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? GITHUB_TIMEOUT_MS);
  try {
    const res = await fetchImpl(RELEASES_LATEST_URL, { method: 'HEAD', redirect: 'manual', signal: controller.signal });
    const tag = RELEASE_TAG_IN_LOCATION.exec(res.headers.get('location') ?? '')?.[1];
    return tag ? releaseFromVersion({ latestTag: tag, checkStatus: 'ok' }) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * /api/version data → installViaBrew 가 쓰는 릴리스 모양. 태그를 모르면 null(아무것도 하지 않는다).
 * stale: 최근 확인이 실패해 마지막으로 알던 태그다 — 새 버전 판단에는 쓰되 "최신입니다" 라고 단정하지 않는다.
 * @param {{ latestTag?: string|null, checkStatus?: string }|null} data
 * @returns {{ tag_name: string, html_url: string, stale: boolean } | null}
 */
export function releaseFromVersion(data) {
  const tag = typeof data?.latestTag === 'string' ? data.latestTag.trim() : '';
  if (!tag) return null;
  const bare = tag.replace(/^[vV]/, '');
  return { tag_name: tag, html_url: `${RELEASE_PAGE_BASE}v${bare}`, stale: data.checkStatus !== 'ok' };
}

/**
 * 확인 최소 간격 게이트. mark() 는 확인했다고 기록만, tryEnter() 는 간격이 지났을 때만 기록하고 true.
 * @param {{ minIntervalMs?: number, now?: () => number }} [opts]
 */
export function createCheckGate(opts = {}) {
  const minIntervalMs = opts.minIntervalMs ?? FOCUS_MIN_INTERVAL_MS;
  const now = opts.now ?? Date.now;
  let last = null;
  return {
    mark() { last = now(); },
    tryEnter() {
      const t = now();
      if (last !== null && t - last < minIntervalMs) return false;
      last = t;
      return true;
    },
  };
}
