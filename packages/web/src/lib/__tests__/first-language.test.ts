/** first-language.test.ts — 처음 켰을 때의 언어. 창, 첫 그림(index.html), 맥 메뉴가 같은 답을 낸다 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { knownTag, pickLang } from '../../../../desktop/src/main/desktop-text.js';
import { LANG_STORAGE_KEY, resolveInitialLang } from '../i18n';

const html = readFileSync(join(__dirname, '../../../index.html'), 'utf8');
const firstPaint = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((code) => code.includes('documentElement.lang'))!;

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

it.each([
  [['ko-KR'], 'ko'], [['en-US'], 'en'], [['ja-JP'], 'ja'], [['zh-Hans-CN'], 'zh'], [['zh-TW'], 'zh'],
  [['fr-FR'], 'en'], [['fr-FR', 'ko-KR'], 'ko'], [['fr-FR', 'de-DE', 'ja-JP'], 'ja'], [['kok-IN'], 'en'],
])('맥의 언어가 %j 이면 %s', (languages, lang) => {
  localStorage.removeItem(LANG_STORAGE_KEY);
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
  new Function(firstPaint)();
  expect([resolveInitialLang(), document.documentElement.lang, pickLang(knownTag(languages))]).toEqual([lang, lang, lang]);
});
