// test-support/locales.ts — 언어리소스(locales/<lang>/<ns>.json)를 테스트에서 읽는 공용 도우미
//
// 언어리소스는 "한 줄에 키 하나" 인 평평한 JSON 이다({ "main.date-filter.custom.label": "직접 지정" }).
// 테스트는 파일을 직접 파싱하지 말고 여기를 거친다 — flattenLocale 로 펴서 돌려주므로 파일 모양
// (중첩/평평)과 무관하게 같은 키로 찾는다. 런타임 로더(lib/i18n.ts)와 같은 함수다.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flattenLocale, type FlatLocale } from '../lib/locale-flat';

export const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
export type Lang = (typeof LANGS)[number];
export type Ns = 'common' | 'request' | 'badges' | 'session' | 'ui';

export const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../locales');

const cache = new Map<string, FlatLocale>();

/** <lang>/<ns>.json 을 평평한 key→value 로 읽는다(파일당 한 번 읽고 캐시). */
export function loadLocale(lang: string, ns: Ns | string = 'ui'): FlatLocale {
  const id = `${lang}/${ns}`;
  let flat = cache.get(id);
  if (!flat) {
    flat = flattenLocale(JSON.parse(readFileSync(join(LOCALES_DIR, lang, `${ns}.json`), 'utf8')));
    cache.set(id, flat);
  }
  return flat;
}

/** 파일에 적힌 키 순서 그대로(평평한 파일) — 키 순서 규칙 검사용(lib/locale-order). */
export function localeKeyOrder(lang: string, ns: Ns | string = 'ui'): string[] {
  return Object.keys(JSON.parse(readFileSync(join(LOCALES_DIR, lang, `${ns}.json`), 'utf8')) as Record<string, unknown>);
}

/** 키 하나의 문구. 없으면 undefined. key 는 'ns:key' 또는 ns 를 따로 준다. */
export function msg(lang: string, key: string, ns?: Ns | string): string | undefined {
  if (ns === undefined && key.includes(':')) {
    const i = key.indexOf(':');
    return loadLocale(lang, key.slice(0, i))[key.slice(i + 1)];
  }
  return loadLocale(lang, ns ?? 'ui')[key];
}

/**
 * prefix 아래 키들을 prefix 를 뗀 상대 키로 돌려준다 — 예: under(flat, 'settings-view.sheet')
 * → { 'hint.ok': '…', 'title': '…' }. 예전 중첩 JSON 에서 "묶음 객체" 를 꺼내 쓰던 자리를 대신한다.
 */
export function under(flat: FlatLocale, prefix: string): FlatLocale {
  const p = `${prefix}.`;
  const out: FlatLocale = {};
  for (const [k, v] of Object.entries(flat)) if (k.startsWith(p)) out[k.slice(p.length)] = v;
  return out;
}

/** prefix 바로 아래 이름들(중복 없이, 등장 순서) — 예: childNames(flat, 'stat-tooltip') → ['sessions', 'p95', …]. */
export function childNames(flat: FlatLocale, prefix: string): string[] {
  return [...new Set(Object.keys(under(flat, prefix)).map((k) => k.split('.')[0]))];
}
