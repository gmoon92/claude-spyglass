// lib/locale-flat.ts — 언어리소스를 "한 줄에 키 하나" 인 평평한 key→value 로 다루는 공용 함수
//
// 언어리소스 파일(locales/<lang>/<ns>.json)은 Spring messages_<locale>.properties 처럼 평평한 키를 쓴다:
//   { "main.date-filter.custom.label": "직접 지정" }
// i18next 는 keySeparator:false 로 키 안의 '.' 을 경로로 쪼개지 않는다(lib/i18n.ts).
//
// flattenLocale 는 중첩 객체도 같은 평평한 모양으로 펴 준다 — 이미 평평하면 그대로(멱등).
// 런타임 로더와 언어리소스를 읽는 검사 테스트가 같은 함수를 써서, 파일 모양(중첩/평평)이 바뀌어도
// 키 집합 해석이 한 곳에서 같게 유지된다.

/** 평평한 언어리소스 — 키는 '.' 로 이은 전체 경로, 값은 번역 문자열. */
export type FlatLocale = Record<string, string>;

/**
 * 중첩·평평 어느 모양이든 평평한 key→value 로 편다. 키 순서는 원래 등장 순서(깊이 우선)를 지킨다.
 * 문자열이 아닌 잎(숫자·배열 등)은 언어리소스에 없어야 하므로 버린다.
 */
export function flattenLocale(obj: unknown, prefix = '', out: FlatLocale = {}): FlatLocale {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out[key] = v;
    else if (v && typeof v === 'object' && !Array.isArray(v)) flattenLocale(v, key, out);
  }
  return out;
}
