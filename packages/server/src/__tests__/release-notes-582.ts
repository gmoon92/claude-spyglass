/**
 * 5.8.2 의 packages/server/src/update/release-notes.ts 에서 그대로 옮긴 함수(git show v5.8.2). 고치지 않는다.
 * 이미 나간 앱은 이 함수로 새 배포 노트를 읽는다.
 */
const MAX_ITEMS = 3;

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

