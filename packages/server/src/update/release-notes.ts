/**
 * update/release-notes.ts — 그 판의 배포 글에서 앱이 미리 말해 줄 것 하나: 처음 열 때 오래 걸리는가.
 *
 * 책임:
 *  - 배포 글에 숨겨 둔 표시(SLOW_FIRST_OPEN)를 찾는다. 읽지 못하면 말하지 않는다(false).
 *  - 태그별로 한 번만 가져온다(fetchReleaseNotes). 성공은 프로세스 동안 캐시, 실패는 10분 동안 다시 묻지 않는다 —
 *    GitHub 비인증 한도(시간당 60회)를 서버 최신 태그 확인과 나눠 쓰므로 안내를 보일 때만, 버전마다 한 번.
 *  - 바뀐 내용은 옮기지 않는다. 화면은 링크만 보인다(@spyglass/types releaseNotesUrl).
 *
 * 의존성: 전역 fetch(테스트는 주입). 저장소 이름은 version-checker 와 같다.
 * 호출 흐름: routes/update-prompt GET /api/update/notes → fetchReleaseNotes
 */
import { releaseNotesUrl } from '@spyglass/types';

const REPO = 'gmoon92/claude-spyglass';
const FETCH_TIMEOUT_MS = 5000;
const FAILURE_RETRY_MS = 10 * 60 * 1000;
const TAG_RE = /^v?\d+\.\d+\.\d+$/;
/** 철자는 scripts/check-release-notes.mjs 가 태그를 만들기 전에 본다. */
const SLOW_FIRST_OPEN = '<!-- slow-first-open -->';

export interface ReleaseNotes {
  tag: string;
  slowFirstOpen: boolean;
  /** url·items 는 업데이트 전에 열어 둔 5.8.2 까지의 화면이 읽는다. items 가 없으면 그 화면이 멈춘다. */
  url: string;
  items: [];
}

type Cached = { body: string | null; failedAt: number | null };
const cache = new Map<string, Cached>();

/** 테스트 전용 — 캐시 비우기. */
export function resetReleaseNotesCache(): void {
  cache.clear();
}

/**
 * 태그 형식이 아니면 null(호출처 400).
 * @param fetchImpl 테스트 주입. now 도 주입(실패 재시도 간격 검증).
 */
export async function fetchReleaseNotes(
  tag: string,
  lang: string,
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
): Promise<ReleaseNotes | null> {
  const t = tag.trim();
  if (!TAG_RE.test(t)) return null;
  const normalized = t.startsWith('v') ? t : `v${t}`;

  let entry = cache.get(normalized);
  const retryable = entry?.failedAt != null && now - entry.failedAt >= FAILURE_RETRY_MS;
  if (!entry || retryable) {
    entry = { body: null, failedAt: now };
    try {
      const res = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/tags/${normalized}`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      });
      if (res.ok) {
        const json = (await res.json()) as { body?: unknown } | null;
        if (typeof json?.body === 'string') entry = { body: json.body, failedAt: null };
      }
    } catch {
      // 네트워크·시간 초과 — 실패로 두고 FAILURE_RETRY_MS 뒤 다시 묻는다.
    }
    cache.set(normalized, entry);
  }
  return { tag: normalized, slowFirstOpen: entry.body?.includes(SLOW_FIRST_OPEN) ?? false, url: releaseNotesUrl(normalized, lang)!, items: [] };
}
