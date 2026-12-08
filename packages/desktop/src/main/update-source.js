/**
 * update-source.js — 데스크톱 업데이트 확인의 출처(서버 /api/version)와 확인 간격 판단.
 *
 * 왜:
 *   앱이 GitHub REST API 를 직접 부르면 비인증 한도(시간당 60회)를 서버·웹과 나눠 써 403 으로 막힌다.
 *   최신 태그 확인은 서버 한 곳(version-checker)이 하고, 앱은 그 결과만 읽는다.
 *   앱이 attach 만 한 서버(brew services 등)여도 같은 /api/version 이라 값이 같다.
 *
 * 책임: 판단만 한다(electron 의존 없음 — 테스트 가능). 설치·알림·재시작은 auto-updater.js.
 *
 * 의존성: 서버 GET /api/version → { success, data: { latestTag, updateAvailable, checkStatus, ... } }
 *   updateAvailable 은 쓰지 않는다 — 서버 자신의 설치 버전과 비교한 값이라, 앱 버전과의 비교는 auto-updater 가 한다.
 *
 * 호출 흐름: auto-updater.checkForUpdates → fetchServerVersion → releaseFromVersion → (compareSemver · installViaBrew)
 *            auto-updater.startAutoUpdate → createCheckGate (창 포커스 확인의 최소 간격)
 */

const RELEASE_PAGE_BASE = 'https://github.com/gmoon92/claude-spyglass/releases/tag/';
/** 로컬 서버라 짧게 — 응답 못 하면 이번 확인은 건너뛴다. */
const FETCH_TIMEOUT_MS = 3000;
/** 창 포커스 때 확인하는 최소 간격. 사용자 설정 아님. */
export const FOCUS_MIN_INTERVAL_MS = 5 * 60 * 1000;

/**
 * 서버 /api/version 의 data. 알 수 없으면(서버 주소 없음, 네트워크 오류, 시간 초과, 비정상 응답) null.
 * @param {string|null} origin 서버 origin (예: http://127.0.0.1:45277)
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [opts]
 * @returns {Promise<object|null>}
 */
export async function fetchServerVersion(origin, opts = {}) {
  if (!origin) return null;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${origin}/api/version`, { signal: controller.signal });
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
