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
import { OBS_TOOLTIP_KEYS } from '../tooltip';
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

  it('툴팁 키 레지스트리와 4개 언어 obs-tooltip 키가 같다(지운 cache-health 가 남지 않고, 새 카드 키가 빠지지 않는다)', () => {
    const registry = [...OBS_TOOLTIP_KEYS].sort();
    for (const ui of [koUi, enUi, jaUi, zhUi] as unknown as Array<Record<string, Record<string, unknown>>>) {
      expect(Object.keys(ui['obs-tooltip']).sort()).toEqual(registry);
    }
    expect(registry).not.toContain('cache-health');
  });
});

describe('캐시 적중률 카드 — 추정 표시·정의 (ops: cache-trend estimated, 분모 = 새 입력 + 캐시 쓰기 + 캐시 읽기)', () => {
  const base = { buckets: [{ hit_rate: 0.9 }], hit_rate_now: 0.9, savings_tokens_total: 100 };

  it('estimated 면 토큰 카드와 같은 추정 표시를 붙인다', () => {
    const html = renderToStaticMarkup(<CacheHealthCard payload={{ ...base, estimated: true }} />);
    expect(html).toMatch(/class="obs-card-sub">[^<]*t:ui:obs-panel\.estimated/);
  });

  it('estimated 가 아니면 붙이지 않는다', () => {
    const html = renderToStaticMarkup(<CacheHealthCard payload={base} />);
    expect(html).not.toContain('obs-panel.estimated');
  });

  it('툴팁 정의는 전체 입력(새 입력 + 캐시 쓰기 + 캐시 읽기) 기준 — 4개 언어', () => {
    const expected: Record<string, string[]> = {
      ko: ['새 입력', '캐시 쓰기', '캐시 읽기'],
      en: ['new input', 'cache write', 'cache read'],
      ja: ['新しい入力', 'キャッシュ書き込み', 'キャッシュ読み取り'],
      zh: ['新输入', '缓存写入', '缓存读取'],
    };
    const all = { ko: koUi, en: enUi, ja: jaUi, zh: zhUi } as unknown as Record<string, Record<string, Record<string, any>>>;
    for (const [lang, words] of Object.entries(expected)) {
      const desc: string = all[lang]['obs-tooltip']['cache-hit'].desc;
      for (const w of words) expect(desc, `${lang}: ${w}`).toContain(w);
      expect(desc, `${lang}: 예전 분모 문구가 남음`).not.toMatch(/\(input \+ cache read\)|입력 \+ 캐시 읽기\)\)/);
    }
  });
});
