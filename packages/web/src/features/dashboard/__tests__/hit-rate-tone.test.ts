/**
 * hit-rate-tone.test.ts — 캐시 적중률 색은 한 곳에서 정하고, 카드마다 같다 (색 통일)
 *
 * 재현한 문제: 같은 70%/30% 경계인데 오른쪽 캐시 패널은 초록·주황·빨강, 왼쪽 위 캐시 카드는 초록·파랑·주황이었다
 *   (cache-stats.ts computeHitRateView, obs-card-data.ts cacheHealthTrendCls 가 따로 정함). 30~70% 가 한쪽은 주의(주황),
 *   한쪽은 파랑(정보)으로 보였고, 30% 미만은 한쪽이 나쁨(빨강), 한쪽이 주의(주황)였다.
 *
 * 검증 핵심: 공용 hitRateTone 이 정상(≥70%)·주의(≥30%)·나쁨으로 나누고, 두 화면의 클래스가 CSS 에서
 *   정상=--success, 주의=--warn, 나쁨=--error 로 칠해진다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hitRateTone } from '../hit-rate-tone';
import { computeHitRateView } from '../cache-stats';
import { cacheHealthTrendCls } from '../obs-card-data';
import { msg } from '../../../test-support/locales';

const CSS_DIR = join(__dirname, '../../../../assets/css');
const css = (f: string) => readFileSync(join(CSS_DIR, f), 'utf8');

/** `<selector> { ... color|background: var(--x) ... }` 에서 --x 를 꺼낸다. */
function colorVar(sheet: string, selector: string, prop: 'color' | 'background'): string | null {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = sheet.match(new RegExp(`${esc}\\s*\\{[^}]*?${prop}:\\s*var\\((--[\\w-]+)\\)`));
  return m ? m[1] : null;
}

const EXPECTED = { good: '--success', warn: '--warn', bad: '--error' } as const;

describe('hitRateTone — 한 곳에서 정하는 경계', () => {
  it('≥70% 정상, ≥30% 주의, 그 밖은 나쁨', () => {
    expect(hitRateTone(0.7)).toBe('good');
    expect(hitRateTone(0.95)).toBe('good');
    expect(hitRateTone(0.6999)).toBe('warn');
    expect(hitRateTone(0.3)).toBe('warn');
    expect(hitRateTone(0.2999)).toBe('bad');
    expect(hitRateTone(0)).toBe('bad');
  });
});

describe('캐시 패널과 캐시 카드의 색이 같다', () => {
  const panel = css('cache-panel.css');
  const obs = css('obs-panel.css');
  it.each([0.9, 0.7, 0.5, 0.3, 0.1])('적중률 %s', (rate) => {
    const want = EXPECTED[hitRateTone(rate)];
    const panelCls = computeHitRateView(rate).legacyToneCls;
    expect(colorVar(panel, `.cache-bar-fill.${panelCls}`, 'background')).toBe(want);
    const cardCls = cacheHealthTrendCls(rate);
    expect(colorVar(obs, `.obs-card-trend.${cardCls}`, 'color')).toBe(want);
  });
});

// 색을 맞춘 뒤에도 캐시 카드 툴팁(obs-tooltip.cache-hit.desc)은 4개 언어 모두 예전 색 '초록·파랑·주황'을 적고 있었다.
// 두 툴팁이 화면과 같은 색 이름(초록·주황·빨강)을 같은 순서로 쓰는지 고정한다.
describe('캐시 적중률 툴팁의 색 이름 — 화면 색과 같다', () => {
  const COLORS: Record<string, { use: [string, string, string]; old: string }> = {
    ko: { use: ['초록', '주황', '빨강'], old: '파랑' },
    en: { use: ['green', 'orange', 'red'], old: 'blue' },
    ja: { use: ['緑', 'オレンジ', '赤'], old: '青' },
    zh: { use: ['绿色', '橙色', '红色'], old: '蓝色' },
  };
  const order = (text: string, words: string[]) => words.map((w) => text.indexOf(w));

  for (const [lang, { use, old }] of Object.entries(COLORS)) {
    it(`${lang}: 캐시 카드·캐시 패널 툴팁 모두 ${use.join('·')}`, () => {
      for (const key of ['obs-tooltip.cache-hit.desc', 'cache-panel.hit-rate.desc']) {
        const text = msg(lang, key, 'ui') ?? '';
        const pos = order(text, use);
        expect(pos.every((p) => p >= 0), `${lang} ${key}`).toBe(true);
        expect([...pos].sort((a, b) => a - b), `${lang} ${key} 순서`).toEqual(pos);
        expect(text, `${lang} ${key}`).not.toContain(old);
      }
    });
  }
});
