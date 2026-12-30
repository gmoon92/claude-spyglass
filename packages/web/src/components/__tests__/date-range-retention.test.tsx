/**
 * date-range-retention.test.tsx — 기간 선택에서 보관 기간과 같은 범위의 고정 선택지를 숨긴다 (5.1 C5, 검증 판정 F12)
 *
 * 배경: 보관이 30일이면 '최근 30일' 과 '보관 기간 전체(30일)' 가 같은 범위인데 둘 다 보였다.
 * 지키는 것: 고정 선택지 가운데 길이가 보관 일수 이상인 것은 숨긴다. 보관이 365일이면 둘 다 남는다.
 *   보관 일수를 아직 모르면(읽기 전·옛 서버) 숨기지 않는다. 새 설정 키 없음 — 일수는 GET /api/settings/retention.
 *   홈 단추는 보관 일수보다 긴 것만 숨긴다 — 홈의 두 카드는 지난 합계까지 세어 '최근 30일' 과 '전체' 가 다르다.
 *   저장된(cs.dateRange) 보관 일수보다 긴 선택지는 '보관 기간 전체' 로 바꾸고, 보관 일수와 같은 것은 저장값을 두고
 *   홈 밖 화면만 '보관 기간 전체' 로 읽는다 — 그 화면의 기간 메뉴와 문서 건강 요약 줄이 같은 값을 읽는다(C5 수정 1).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DateRangeDropdown, rangeLabel, visiblePresets } from '../DateRangeDropdown';
import { loadRetention, resetRetentionForTests } from '../../lib/retention';
import { RetentionRangeSync } from '../../app/App';
import { HomeHeading } from '../../app/browse/HomeHeading';
import { useAppStore, useFittedRange, type ActiveRange } from '../../stores/app-store';
import { docsHealthPeriodLabel } from '../../features/docs-health/period-label';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function withRetention(days: number): Promise<void> {
  const fake = (async () => new Response(JSON.stringify({ success: true, data: { days, summaryDays: 365 } }), { status: 200 })) as unknown as typeof fetch;
  await loadRetention(fake);
}
const optionValues = (html: string) => [...html.matchAll(/role="option"[^>]*data-value="([^"]+)"/g)].map((m) => m[1]);

describe('기간 선택 — 보관 기간과 겹치는 고정 선택지 (C5)', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => { try { localStorage.clear(); } catch { /* 없음 */ } useAppStore.getState().setActiveRange(null); });
  afterEach(() => { resetRetentionForTests(); globalThis.fetch = realFetch; });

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

  /** 저장된 '30d' 를 가진 채 앱이 뜨고 보관 일수를 읽는다 — 문서 화면의 기간 메뉴·문서 건강 요약 줄이 읽는 이름을 돌려준다. */
  async function savedThirtyDays(days: number): Promise<{ menu: string; docs: string; stored: string | null }> {
    useAppStore.getState().setActiveRange({ type: 'preset', value: '30d' });
    const fake = (async () => new Response(JSON.stringify({ success: true, data: { days, summaryDays: 365 } }), { status: 200 })) as unknown as typeof fetch;
    const host = document.createElement('div');
    const root = createRoot(host);
    globalThis.fetch = fake;
    let range: ActiveRange = null;
    const OtherScreen = (): null => { range = useFittedRange(); return null; };
    await act(async () => { root.render(<><RetentionRangeSync /><OtherScreen /></>); });
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
    act(() => root.unmount());
    const t = (k: string) => k;
    return {
      menu: renderToStaticMarkup(<DateRangeDropdown activeRange={range} />).match(/ds-dropdown-trigger-label">([^<]+)</)![1],
      docs: docsHealthPeriodLabel(range, days, t, 'fallback'),
      stored: rangeLabel(range, t, days) && localStorage.getItem('cs.dateRange'),
    };
  }

  it('보관 7일 + 저장된 최근 30일 → 원천이 보관 기간 전체로 바뀐다', async () => {
    const { menu, stored } = await savedThirtyDays(7);
    expect(useAppStore.getState().activeRange).toEqual({ type: 'preset', value: 'all' });
    expect(menu).toBe('ui:main.date-filter.all.label-days');
    expect(JSON.parse(stored!).value).toBe('all');
  });

  it('보관 30일 + 저장된 최근 30일 → 저장값은 남고, 문서 화면의 메뉴와 문서 건강 요약 줄은 보관 기간 전체를 말한다', async () => {
    const { menu, docs, stored } = await savedThirtyDays(30);
    expect(useAppStore.getState().activeRange).toEqual({ type: 'preset', value: '30d' });
    expect(menu).toBe('ui:main.date-filter.all.label-days');
    expect(docs).toBe('ui:main.date-filter.all.label');
    expect(JSON.parse(stored!).value).toBe('30d');
  });

  it('보관 365일 + 저장된 최근 30일 → 그대로 최근 30일', async () => {
    const { menu, docs } = await savedThirtyDays(365);
    expect(useAppStore.getState().activeRange).toEqual({ type: 'preset', value: '30d' });
    expect(menu).toBe('ui:main.date-filter.30d.label');
    expect(docs).toBe('ui:main.date-filter.30d.label');
  });

  it('visiblePresets — 길이가 보관 일수 이상이면 숨기고, 일수를 모르면 그대로', () => {
    expect(visiblePresets(7)).toEqual(['1h', 'today', 'yesterday', 'all']);
    expect(visiblePresets(31)).toEqual(['1h', 'today', 'yesterday', '7d', '30d', 'all']);
    expect(visiblePresets(null)).toEqual(['1h', 'today', 'yesterday', '7d', '30d', 'all']);
  });

  const thirty = (): HTMLElement | null => document.querySelector('[data-period="30d"]');
  async function openHome(fetchImpl: typeof fetch): Promise<() => void> {
    globalThis.fetch = fetchImpl;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => { root.render(<MemoryRouter><HomeHeading /></MemoryRouter>); });
    return () => { act(() => root.unmount()); host.remove(); };
  }
  const never = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;

  it('홈: 보관 30일이면 「30일」 단추가 남고, 저장된 30일이 눌린 채로 보인다', async () => {
    localStorage.setItem('spyglass:retention', JSON.stringify({ days: 30, summaryDays: 365 }));
    useAppStore.getState().setActiveRange({ type: 'preset', value: '30d' });
    const close = await openHome(never);
    expect(thirty()!.getAttribute('aria-pressed')).toBe('true');
    close();
  });

  it('지난번 보관 일수를 기억해, 새로고침 뒤 답이 오기 전에도 「30일」 단추를 보였다 지우지 않는다', async () => {
    localStorage.setItem('spyglass:retention', JSON.stringify({ days: 7, summaryDays: 365 }));
    const close = await openHome(never);
    expect(thirty()).toBeNull();
    expect(document.querySelector('.home-period')!.hasAttribute('data-pending')).toBe(false);
    close();
  });

  it('기억한 값이 없는 첫 그림은 단추 줄의 자리만 두고, 답이 오면 보인다', async () => {
    let answer: (r: Response) => void = () => {};
    const close = await openHome((() => new Promise<Response>((res) => { answer = res; })) as unknown as typeof fetch);
    expect(document.querySelector('.home-period')!.hasAttribute('data-pending')).toBe(true);
    await act(async () => { answer(new Response(JSON.stringify({ success: true, data: { days: 7, summaryDays: 365 } }), { status: 200 })); });
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('.home-period')!.hasAttribute('data-pending')).toBe(false);
    expect(thirty()).toBeNull();
    close();
  });

  it('보관 일수를 끝내 읽지 못해도 단추 줄은 보인다', async () => {
    const close = await openHome((async () => new Response('x', { status: 404 })) as unknown as typeof fetch);
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('.home-period')!.hasAttribute('data-pending')).toBe(false);
    expect(thirty()).not.toBeNull();
    close();
  });
});
