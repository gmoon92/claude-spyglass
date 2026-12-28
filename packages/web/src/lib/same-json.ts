/**
 * lib/same-json.ts — 받은 값의 내용이 앞의 것과 같은가
 *
 * 다시 읽은 응답은 내용이 그대로여도 새 객체라, 그 값을 보는 부품이 모두 다시 그려진다. 같으면 앞 객체를 그대로 쓰는 데 쓴다.
 * JSON 에서 온 값만 받는다(함수·Date·순환 참조 없음).
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((key) => key in y && sameJson(x[key], y[key]));
}
