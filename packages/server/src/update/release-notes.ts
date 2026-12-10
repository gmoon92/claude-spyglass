/**
 * update/release-notes.ts — 업데이트 확인 창의 "바뀐 점" 앞 3줄(update-flow-plan 5-2, 5단계).
 *
 * 책임:
 *  - GitHub 릴리스 본문(마크다운)에서 화면 언어 절(## 한국어 / ## English)의 첫 수준 목록 3개를 꺼낸다(extractHighlights).
 *  - 태그별로 한 번만 가져온다(fetchReleaseNotes). 성공은 프로세스 동안 캐시, 실패는 10분 동안 다시 묻지 않는다 —
 *    GitHub 비인증 한도(시간당 60회)를 서버 최신 태그 확인과 나눠 쓰므로 창을 열 때만, 버전마다 한 번.
 *  - 가져오지 못해도 릴리스 페이지 주소는 돌려준다(화면은 링크만 보인다).
 *
 * 의존성: 전역 fetch(테스트는 주입). 저장소 이름은 version-checker 와 같다.
 * 호출 흐름: routes/update-prompt GET /api/update/notes → fetchReleaseNotes → extractHighlights
 */

const REPO = 'gmoon92/claude-spyglass';
const FETCH_TIMEOUT_MS = 5000;
const FAILURE_RETRY_MS = 10 * 60 * 1000;
const MAX_ITEMS = 3;
const TAG_RE = /^v?\d+\.\d+\.\d+$/;

export interface ReleaseNotes {
  tag: string;
  /** 릴리스 페이지 — 항상 있다([전체 변경 사항 보기]). */
  url: string;
  /** 바뀐 점 앞 3줄(마크다운 기호 제거). 가져오지 못하면 빈 배열. */
  items: string[];
}

/** 화면 언어 → 본문 절 제목. ko 만 한국어 절, 나머지는 영어 절(ja·zh 절은 쓰지 않는다). */
function sectionTitleFor(lang: string): RegExp {
  return lang === 'ko' ? /^##\s+한국어\s*$/ : /^##\s+English\s*$/i;
}

/** 마크다운 꾸밈 제거 — **굵게**, `코드`, [글](주소) → 글. */
function plain(s: string): string {
  return s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

/**
 * 릴리스 본문 → 앞 3줄. 언어 절이 있으면 그 절 안에서(다음 ## 전까지), 없으면 본문 전체에서
 * 들여쓰기 없는 첫 수준 목록 항목(`- `·`* `)만 센다(하위 설명 줄은 빼고).
 */
export function extractHighlights(body: string, lang: string): string[] {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const title = sectionTitleFor(lang);
  let start = lines.findIndex((l) => title.test(l.trim()));
  let end = lines.length;
  if (start >= 0) {
    const next = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
    if (next > 0) end = next;
  } else {
    start = -1;
  }
  const items: string[] = [];
  for (let i = start + 1; i < end && items.length < MAX_ITEMS; i++) {
    const m = /^[-*]\s+(.+)$/.exec(lines[i]);
    if (m) {
      const text = plain(m[1]);
      if (text) items.push(text);
    }
  }
  return items;
}

export function releasePageUrl(tag: string): string {
  return `https://github.com/${REPO}/releases/tag/${tag}`;
}

type Cached = { body: string | null; failedAt: number | null };
const cache = new Map<string, Cached>();

/** 테스트 전용 — 캐시 비우기. */
export function resetReleaseNotesCache(): void {
  cache.clear();
}

/**
 * 태그의 바뀐 점. 태그 형식이 아니면 null(호출처 400). 가져오기 실패는 items 빈 배열.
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
  const url = releasePageUrl(normalized);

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
  return { tag: normalized, url, items: entry.body ? extractHighlights(entry.body, lang) : [] };
}
