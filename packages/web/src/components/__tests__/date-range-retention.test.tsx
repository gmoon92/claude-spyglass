/**
 * date-range-retention.test.tsx — 기간 선택에서 보관 기간과 같은 범위의 고정 선택지를 숨긴다 (5.1 C5, 검증 판정 F12)
 *
 * 배경: 보관이 30일이면 '최근 30일' 과 '보관 기간 전체(30일)' 가 같은 범위인데 둘 다 보였다.
 * 지키는 것: 고정 선택지 가운데 길이가 보관 일수 이상인 것은 숨긴다. 보관이 365일이면 둘 다 남는다.
 *   보관 일수를 아직 모르면(읽기 전·옛 서버) 숨기지 않는다. 새 설정 키 없음 — 일수는 GET /api/settings/retention.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DateRangeDropdown, rangeLabel, visiblePresets } from '../DateRangeDropdown';
import { loadRetention, resetRetentionForTests } from '../../lib/retention';

async function withRetention(days: number): Promise<void> {
  const fake = (async () => new Response(JSON.stringify({ success: true, data: { days, summaryDays: 365 } }), { status: 200 })) as unknown as typeof fetch;
  await loadRetention(fake);
}
const optionValues = (html: string) => [...html.matchAll(/role="option"[^>]*data-value="([^"]+)"/g)].map((m) => m[1]);

describe('기간 선택 — 보관 기간과 겹치는 고정 선택지 (C5)', () => {
  afterEach(() => resetRetentionForTests());

  it('보관 30일이면 최근 30일이 빠지고 보관 기간 전체가 남는다', async () => {
    await withRetention(30);
    const html = renderToStaticMarkup(<DateRangeDropdown activeRange={{ type: 'preset', value: 'all' }} />);
    expect(optionValues(html)).toEqual(['1h', 'today', 'yesterday', '7d', 'all']);
  });

  it('보관 365일이면 최근 30일과 보관 기간 전체가 둘 다 남는다', async () => {
    await withRetention(365);
    const html = renderToStaticMarkup(<DateRangeDropdown activeRange={{ type: 'preset', value: 'all' }} />);
    expect(optionValues(html)).toEqual(['1h', 'today', 'yesterday', '7d', '30d', 'all']);
  });

  it('전에 고른 최근 30일(저장된 값)이 숨겨지면 같은 범위인 보관 기간 전체로 보이고 그 항목이 선택돼 있다', async () => {
    await withRetention(30);
    const html = renderToStaticMarkup(<DateRangeDropdown activeRange={{ type: 'preset', value: '30d' }} />);
    expect(html).toMatch(/data-value="all"[^>]*aria-selected="true"/);
    expect(html).toContain('ui:main.date-filter.all.label-days');
    expect(html).not.toContain('ui:main.date-filter.30d.label');
    const t = (k: string) => k;
    expect(rangeLabel({ type: 'preset', value: '30d' }, t, 30)).toBe('ui:main.date-filter.all.label-days');
    expect(rangeLabel({ type: 'preset', value: '30d' }, t, 365)).toBe('ui:main.date-filter.30d.label');
  });

  it('visiblePresets — 길이가 보관 일수 이상이면 숨기고, 일수를 모르면 그대로', () => {
    expect(visiblePresets(7)).toEqual(['1h', 'today', 'yesterday', 'all']);
    expect(visiblePresets(31)).toEqual(['1h', 'today', 'yesterday', '7d', '30d', 'all']);
    expect(visiblePresets(null)).toEqual(['1h', 'today', 'yesterday', '7d', '30d', 'all']);
  });
});
