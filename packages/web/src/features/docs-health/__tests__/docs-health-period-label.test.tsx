/**
 * 5.0.1 대조 #6(디자이너 3) — 위 기간 메뉴에서 '최근 1시간'·'오늘'을 골라도 문서 건강 요약 줄이 '최근 1일'로 나왔다.
 * 요약 줄·상세 기간은 메뉴에서 고른 이름을 그대로 쓰고, 사용자 지정·전체만 일수로 적는다.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { mergedData } from '../../../test-support/docs-health-fixture';
import { parseDocsHealth, type DocsHealth } from '../../../lib/docs-health-api';
import { useAppStore } from '../../../stores/app-store';
import { DocsHealthOverview } from '../DocsHealthOverview';
import { docsHealthPeriodLabel } from '../period-label';

const t = (k: string, v?: Record<string, unknown>): string => (v ? `${k}:${JSON.stringify(v)}` : k);
const data = parseDocsHealth(mergedData()) as DocsHealth;
ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// 서버 렌더는 zustand 초깃값을 쓰므로 실제 화면처럼 클라이언트로 그린다.
const strip = (): string => {
  const el = document.createElement('div');
  const root = createRoot(el);
  act(() => { root.render(<DocsHealthOverview health={{ status: 'ready', data, refreshing: false, refresh: () => {} }} onOpenDoc={() => {}} />); });
  const out = el.querySelector('[data-basis="period"]')?.textContent ?? '';
  act(() => root.unmount());
  return out;
};

afterEach(() => { useAppStore.setState({ activeRange: null }); });

describe('문서 건강 기간 이름', () => {
  it('메뉴 프리셋은 메뉴 이름 그대로', () => {
    for (const v of ['1h', 'today', 'yesterday', '7d', '30d'] as const) {
      expect(docsHealthPeriodLabel({ type: 'preset', value: v }, 1, t, 'ui:docs-health.strip.period')).toBe(`ui:main.date-filter.${v}.label`);
    }
  });
  it("'전체' 프리셋은 보관 일수를 알면 메뉴와 같은 '보관 기간 전체(n일)'(셸 C5 대조)", () => {
    expect(docsHealthPeriodLabel({ type: 'preset', value: 'all' }, 30, t, 'ui:docs-health.strip.period', 30)).toBe('ui:main.date-filter.all.label-days:{"days":30}');
    expect(docsHealthPeriodLabel({ type: 'preset', value: 'all' }, 30, t, 'ui:docs-health.strip.period')).toBe('ui:main.date-filter.all.label');
  });

  it('사용자 지정·전체(null)는 일수로', () => {
    expect(docsHealthPeriodLabel({ type: 'custom', from: 0, to: 3 * 86_400_000 }, 3, t, 'ui:docs-health.strip.period')).toBe('ui:docs-health.strip.period:{"count":3,"days":3}');
    expect(docsHealthPeriodLabel(null, 30, t, 'ui:docs-health.strip.period')).toBe('ui:docs-health.strip.period:{"count":30,"days":30}');
  });
  it('요약 줄 기간 칸이 고른 메뉴 이름(최근 1시간)을 쓴다', () => {
    useAppStore.setState({ activeRange: { type: 'preset', value: '1h' } });
    const h = strip();
    expect(h).toContain('ui:main.date-filter.1h.label');
    expect(h).not.toContain('ui:docs-health.strip.period');
  });
});
