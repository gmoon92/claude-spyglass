/**
 * lib/locale-order.ts — 언어리소스 키 순서 규칙의 단일 출처(검사 테스트·정렬 스크립트가 함께 쓴다).
 *
 * 왜: 새 키를 파일 끝에 덧붙이면 동시에 도는 브랜치들이 모두 같은 자리(마지막 줄 쉼표)를 고쳐 rebase 마다 충돌했다
 *   (2026-12-11 하루 6번). 같은 접두어 묶음 안의 알파벳 자리에 넣으면 서로 다른 기능의 키가 다른 줄에 들어간다.
 *
 * 규칙: 첫 접두어(첫 '.' 앞)로 묶고, 묶음끼리는 접두어의 알파벳 순, 묶음 안은 키 전체의 알파벳 순.
 *   비교는 코드 포인트 순(로케일 비교 아님) — 어느 기계에서 돌려도 같은 순서.
 * 형식: 한 줄에 키 하나, 들여쓰기 2칸, 끝 줄바꿈(JSON.stringify(obj, null, 2) 와 같은 모양). 키·값은 바꾸지 않는다.
 *
 * 호출: scripts/sort-locales.ts(정렬·--check), src/lib/__tests__/locale-order.test.ts(규칙 검사)
 */

/** 첫 접두어 — 'settings-view.sheet.title' → 'settings-view'. 점이 없으면 키 전체. */
export function localePrefix(key: string): string {
  const i = key.indexOf('.');
  return i < 0 ? key : key.slice(0, i);
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** 키 비교 — 접두어 먼저, 같으면 키 전체. */
export function compareLocaleKeys(a: string, b: string): number {
  return cmp(localePrefix(a), localePrefix(b)) || cmp(a, b);
}

/** 규칙대로 정렬한 키 목록(원본은 바꾸지 않는다). */
export function orderLocaleKeys(keys: readonly string[]): string[] {
  return [...keys].sort(compareLocaleKeys);
}

/**
 * 규칙을 어긴 첫 자리 — 없으면 null. 테스트 실패 문구에 "어느 키 뒤에 어느 키가 왔는지" 를 보이려고 쓴다.
 */
export function firstOrderViolation(keys: readonly string[]): { index: number; prev: string; key: string } | null {
  for (let i = 1; i < keys.length; i++) {
    if (compareLocaleKeys(keys[i - 1], keys[i]) > 0) return { index: i, prev: keys[i - 1], key: keys[i] };
  }
  return null;
}

/** 평평한 언어리소스 객체를 규칙 순서의 파일 본문으로 — 값은 그대로, 2칸 들여쓰기, 끝 줄바꿈. */
export function formatLocaleFile(flat: Record<string, string>): string {
  const keys = orderLocaleKeys(Object.keys(flat));
  if (keys.length === 0) return '{}\n';
  return `{\n${keys.map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(flat[k])}`).join(',\n')}\n}\n`;
}
