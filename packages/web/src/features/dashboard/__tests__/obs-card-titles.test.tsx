/**
 * 좌하단 obs 카드 3개 — 제목·툴팁 회귀 테스트 (ux-clarity D2).
 *
 * 재현한 버그:
 *  - 카드에 제목이 없어 `67.9k / 어제 66.5k`, `100.0% / 절감 9.9M`, `방금 / 최근 활동` 이 무엇인지 알 수 없었다.
 *  - 토큰 카드만 툴팁이 있고 캐시·활동 카드는 마우스를 올려도 설명이 없었다.
 *  - 데이터가 없을 때(빈 카드)도 무슨 카드인지 알 수 있어야 한다.
 *
 * 결정론: t stub(key→`t:key`) 주입 — obs-panel.test.tsx 와 같은 방식.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { i18next } from '../../../lib/i18n';
import { BurnRateCard, CacheHealthCard, LivePulseCard } from '../ObsPanel';
import koUi from '../../../../locales/ko/ui.json';
import enUi from '../../../../locales/en/ui.json';
import jaUi from '../../../../locales/ja/ui.json';
import zhUi from '../../../../locales/zh/ui.json';

beforeAll(async () => { await i18next.changeLanguage('en'); });
afterAll(async () => { await i18next.changeLanguage('ko'); });
beforeEach(() => {
  (globalThis as { __setTestT?: (fn: (key: string) => string) => void }).__setTestT?.((key) => `t:${key}`);
});

function title(html: string): string | null {
  return html.match(/class="obs-card-title"[^>]*>([^<]*)</)?.[1] ?? null;
}
function tooltip(html: string): string | null {
  return html.match(/class="obs-card[^"]*"[^>]*data-obs-tooltip="([^"]*)"/)?.[1] ?? null;
}

const CASES = [
  {
    name: '토큰 카드',
    full: <BurnRateCard payload={{ buckets: [{ tokens: 100 }], current_total: 100, yesterday_same_window: 0, delta_pct: null }} />,
    empty: <BurnRateCard payload={null} />,
    title: 't:ui:obs-panel.title-tokens',
    tip: 'token-24h',
  },
  {
    name: '캐시 카드',
    full: <CacheHealthCard payload={{ buckets: [{ hit_rate: 0.9 }], hit_rate_now: 0.9, savings_tokens_total: 100 }} />,
    empty: <CacheHealthCard payload={null} />,
    title: 't:ui:obs-panel.title-cache',
    tip: 'cache-hit',
  },
  {
    name: '활동 카드',
    full: <LivePulseCard payload={{ active_count: 2, last_event_ts: Date.now() - 5_000, recent_calls: [] }} />,
    empty: <LivePulseCard payload={null} />,
    title: 't:ui:obs-panel.title-activity',
    tip: 'last-activity',
  },
];

describe('obs 카드 제목·툴팁', () => {
  for (const c of CASES) {
    it(`${c.name} — 값이 있을 때 제목과 툴팁`, () => {
      const html = renderToStaticMarkup(c.full);
      expect(title(html)).toBe(c.title);
      expect(tooltip(html)).toBe(c.tip);
    });
    it(`${c.name} — 빈 카드도 제목을 보인다`, () => {
      const html = renderToStaticMarkup(c.empty);
      expect(title(html)).toBe(c.title);
    });
  }

  it('제목·툴팁 문구가 4개 언어에 있다', () => {
    for (const ui of [koUi, enUi, jaUi, zhUi] as unknown as Array<Record<string, Record<string, any>>>) {
      for (const k of ['title-tokens', 'title-cache', 'title-activity']) expect(ui['obs-panel'][k]).toBeTruthy();
      for (const k of ['cache-hit', 'last-activity']) {
        expect(ui['obs-tooltip'][k].title).toBeTruthy();
        expect(ui['obs-tooltip'][k].desc).toBeTruthy();
      }
    }
  });
});
