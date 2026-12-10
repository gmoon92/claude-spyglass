/**
 * 문서 건강 상세 문구(docs-health.detail.*) — 줄표·가운데점을 쓰지 않는다(원장 문구 규칙, 중간 대장 지적).
 * 한 줄 한 정보라 두 정보를 줄표(—·–)나 가운데점(·・•)으로 잇지 않는다. 4개 언어 모두.
 */
import { describe, it, expect } from 'vitest';
import { LANGS, loadLocale } from '../../../test-support/locales';

const BANNED = /[—–·・•∙‧]/;

describe.each(LANGS)('docs-health.detail.* 문구 — %s', (lang) => {
  it('줄표·가운데점이 없다', () => {
    const flat = loadLocale(lang, 'ui');
    const bad = Object.entries(flat).filter(([k, v]) => k.startsWith('docs-health.detail.') && BANNED.test(String(v)));
    expect(bad).toEqual([]);
  });
});
