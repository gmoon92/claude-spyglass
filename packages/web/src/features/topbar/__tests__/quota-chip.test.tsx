/**
 * quota-chip.test.tsx — 상단 줄 한도 칸 화면(주 화면 v4 T-2 · F13 팝오버 · 앵커 limits)
 *
 * 단정:
 *  - 칸: 아이콘·이름·값·다시 차는 시각, 관측 지남이면 그 표시. 막힘이면 값 없음.
 *  - 누르면 팝오버(5시간·주간 줄, 값 없는 창은 —, 관측 시각·출처). 바깥 클릭·Esc 로 닫히고 Esc 는 다른 Esc 처리로 새지 않는다.
 *  - 앵커: 감싼 요소 id="limits", 주소 해시가 #limits 면 처음부터 열린다(메뉴 막대 ② 한도 줄).
 *  - 요청 거절(429) 줄은 값이 있을 때만(서버 F04 뒤).
 *  - 값이 없으면(구독 아님 등) 칸 자체가 없다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ensureDom } from '../../../test-support/ensure-dom';
import { ScreenContext } from '../../../lib/screen-visible';
import { QuotaChip, QuotaChipView } from '../QuotaChip';
import type { QuotaChipView as View } from '../quota-view';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const view = (over: Partial<View> = {}): View => ({
  tone: 'warning', icon: 'warn', name: 'WEEK', value: '99%', reset: 'MON 09:00', stale: null, refilledAt: null, fiveListed: true, source: 'proxy', forecast: null, differ: [],
  rows: [
    { name: 'FIVE', pct: null, value: null, tone: 'neutral', reset: null, empty: 'no-value', refilledAt: null },
    { name: 'WEEK', pct: 99, value: '99%', tone: 'warning', reset: 'MON 09:00', empty: null, refilledAt: null },
  ],
  ...over,
});

describe('QuotaChipView — 마크업', () => {
  it('칸: 색·이름·값·시각, 앵커 id', () => {
    const html = renderToStaticMarkup(<QuotaChipView view={view()} observedAt={null} count429={null} last429At={null} />);
    expect(html).toContain('id="limits"');
    expect(html).toContain('class="quota-chip warning"');
    expect(html).toMatch(/<span class="q-name">WEEK<\/span><b class="data-num">99%<\/b><small class="data-num">MON 09:00<\/small>/);
    expect(html).not.toContain('quota-fly');
  });
  it('막힘이면 값 없음, 관측 지남이면 표시', () => {
    const html = renderToStaticMarkup(<QuotaChipView view={view({ tone: 'danger', icon: 'error', name: 'HIT', value: null, stale: '20m' })} observedAt={1} count429={null} last429At={null} />);
    expect(html).not.toContain('<b class="data-num">');
    expect(html).toContain('class="q-stale"');
  });
  it('다 쓰는 시각은 말할 근거가 있을 때만 한 줄', () => {
    const open = (forecast: string | null) => renderToStaticMarkup(<QuotaChipView view={view({ forecast })} observedAt={null} count429={null} last429At={null} initiallyOpen />);
    expect(open('FULL 14:10')).toContain('FULL 14:10</p>');
    expect(open(null)).not.toContain('quota-forecast');
  });
  it('처음부터 열기 — 팝오버 줄(값 없는 창은 —), 429 줄은 값이 있을 때만', () => {
    const html = renderToStaticMarkup(<QuotaChipView view={view()} observedAt={Date.now()} count429={3} last429At={Date.now()} initiallyOpen />);
    expect(html).toContain('class="quota-fly"');
    expect(html).toContain('data-quota-row="empty"');
    // #7 줄표 대신 "정보 없음"(흐림)
    expect(html).toContain('ui:quota.no-value');
    expect(html).not.toContain('>—<');
    expect(html).toContain('data-quota-row="warning"');
    expect(html).toContain('ui:quota.throttled');
    const no429 = renderToStaticMarkup(<QuotaChipView view={view()} observedAt={null} count429={null} last429At={null} initiallyOpen />);
    expect(no429).not.toContain('ui:quota.throttled');
  });
  it('줄의 값은 받은 글 그대로, 출처와 두 값의 차이를 적는다', () => {
    const v = view();
    const rows = v.rows.map((r) => (r.pct === null ? r : { ...r, value: 'AT LEAST 99%' }));
    const html = renderToStaticMarkup(<QuotaChipView view={{ ...v, rows, source: 'statusline', differ: ['80 vs 38'] }} observedAt={1} count429={null} last429At={null} initiallyOpen />);
    expect(html).toContain('AT LEAST 99%</b>');
    expect(html).toContain('ui:quota.source-statusline');
    expect(html).toContain('data-quota-differ="true">80 vs 38<');
    const closed = renderToStaticMarkup(<QuotaChipView view={view({ differ: ['80 vs 38'] })} observedAt={1} count429={null} last429At={null} />);
    expect(closed).toMatch(/data-tip="[^"]*80 vs 38"/);
  });
  it('#7 리셋이 지난 창은 "정보 없음" 대신 "다시 참"', () => {
    const v = view();
    const rows = v.rows.map((r) => (r.pct === null ? { ...r, empty: 'refilled' as const, refilledAt: '09:30' } : r));
    const html = renderToStaticMarkup(<QuotaChipView view={{ ...v, rows }} observedAt={null} count429={null} last429At={null} initiallyOpen />);
    expect(html).toContain('data-quota-row="refilled"');
    expect(html).toContain('>ui:quota.refilled<');
    expect(html).not.toContain('ui:quota.no-value');
    // 툴팁 두 줄 — "{시각}에 다시 찼습니다." / "새 사용량은 다음 요청 때 들어옵니다."
    expect(html).toContain('data-tip-title="ui:quota.refilled-at');
    expect(html).toContain('data-tip="ui:quota.refilled-next"');
    const noTime = renderToStaticMarkup(<QuotaChipView view={{ ...v, rows: rows.map((r) => ({ ...r, refilledAt: null })) }} observedAt={null} count429={null} last429At={null} initiallyOpen />);
    expect(noTime).toContain('data-tip-title="ui:quota.refilled-done"');
  });
});

describe('5.1 C6 대조 차이 — 마크업', () => {
  it('Q1 두 창 다 다시 참 — 칸에 "다시 참", 시각 칸 없음, 칸 툴팁은 다시 찬 시각 두 줄', () => {
    const html = renderToStaticMarkup(<QuotaChipView view={view({ tone: 'neutral', icon: 'gauge', name: 'FIVE', value: 'REFILLED', reset: null, refilledAt: '09:30' })} observedAt={null} count429={null} last429At={null} />);
    expect(html).toContain('<b class="data-num">REFILLED</b>');
    expect(html).not.toContain('<small class="data-num"></small>');
    expect(html).toContain('data-tip-title="ui:quota.refilled-at');
    expect(html).toContain('data-tip="ui:quota.refilled-next"');
  });
  it('Q2 5시간 줄이 없으면 출처 툴팁(5시간 창 문장)을 달지 않는다', () => {
    const html = renderToStaticMarkup(<QuotaChipView view={view({ fiveListed: false })} observedAt={null} count429={null} last429At={null} initiallyOpen />);
    expect(html).not.toContain('ui:quota.source-tip');
    expect(html).toContain('ui:quota.source');
    expect(renderToStaticMarkup(<QuotaChipView view={view()} observedAt={null} count429={null} last429At={null} initiallyOpen />)).toContain('ui:quota.source-tip');
  });
  it('Q3 요청 거절 0번은 색 없음, 1번 이상만 주의 색', () => {
    const zero = renderToStaticMarkup(<QuotaChipView view={view()} observedAt={null} count429={0} last429At={null} initiallyOpen />);
    expect(zero).toContain('ui:quota.throttled');
    expect(zero).not.toContain('kv-val data-num warning');
    const some = renderToStaticMarkup(<QuotaChipView view={view()} observedAt={null} count429={2} last429At={null} initiallyOpen />);
    expect(some).toContain('kv-val data-num warning');
  });
});

describe('QuotaChipView — 열고 닫기', () => {
  let container: HTMLElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<QuotaChipView view={view()} observedAt={null} count429={null} last429At={null} />));
  });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
  const chip = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>('.quota-chip')!;
  const fly = (): Element | null => container.querySelector('.quota-fly');

  it('누르면 열리고 바깥을 누르면 닫힌다 — 열린 동안은 단추 툴팁을 숨긴다(#6, 팝오버 첫 줄을 가림)', () => {
    expect(chip().getAttribute('data-tip')).not.toBeNull();
    act(() => chip().click());
    expect(chip().getAttribute('data-tip')).toBeNull();
    expect(chip().getAttribute('aria-expanded')).toBe('true');
    expect(fly()).not.toBeNull();
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(fly()).toBeNull();
  });
  it('Esc 는 팝오버만 닫는다', () => {
    let leaked = 0;
    const other = (e: KeyboardEvent): void => { if (e.key === 'Escape') leaked += 1; };
    document.addEventListener('keydown', other);
    act(() => chip().click());
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(fly()).toBeNull();
    expect(leaked).toBe(0);
    document.removeEventListener('keydown', other);
  });
});

describe('QuotaChip — 데이터·앵커', () => {
  let container: HTMLElement;
  let root: Root;
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; globalThis.fetch = realFetch; });
  const flush = async (): Promise<void> => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
  const respond = (data: unknown): void => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ success: true, data }), { status: 200 })) as unknown as typeof fetch;
  };
  const ok = { state: 'ok', observed_at: Date.now(), status: 'allowed', representative_claim: 'five_hour',
    five_hour: { used_percentage: 62, resets_at: Date.now() + 3600e3, status: 'allowed' }, seven_day: null };

  it('#limits 로 들어오면 팝오버가 열려 있다', async () => {
    respond(ok);
    act(() => root.render(<MemoryRouter initialEntries={['/usage#limits']}><QuotaChip /></MemoryRouter>));
    await flush();
    expect(container.querySelector('.quota-chip')?.getAttribute('aria-expanded')).toBe('true');
  });
  it('화면이 숨으면 팝오버를 닫고 읽지 않는다 — Esc 는 보이는 화면으로 간다. 같은 주소로 다시 오면 열린다', async () => {
    respond(ok);
    const show = async (visible: boolean, visit: number): Promise<void> => {
      await act(async () => root.render(
        <MemoryRouter initialEntries={['/usage#limits']}><ScreenContext.Provider value={{ visible, visit }}><QuotaChip /></ScreenContext.Provider></MemoryRouter>,
      ));
      await flush();
    };
    const expanded = (): string | null | undefined => container.querySelector('.quota-chip')?.getAttribute('aria-expanded');
    await show(true, 1);
    expect(expanded()).toBe('true');
    await show(false, 1);
    const asked = vi.mocked(globalThis.fetch).mock.calls.length;
    const esc = vi.fn();
    document.addEventListener('keydown', esc);
    act(() => { window.dispatchEvent(new Event('focus')); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    document.removeEventListener('keydown', esc);
    expect(esc).toHaveBeenCalledTimes(1);
    expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(asked);
    expect(expanded()).toBe('false');
    await show(true, 2);
    expect(expanded()).toBe('true');
  });
  it('구독이 아니면(state none) 칸이 없다', async () => {
    respond({ state: 'none', observed_at: Date.now(), status: null, representative_claim: null, five_hour: null, seven_day: null });
    act(() => root.render(<MemoryRouter><QuotaChip /></MemoryRouter>));
    await flush();
    expect(container.querySelector('.quota-chip')).toBeNull();
  });

  it('서버 한도 판정(limits 항목)이 있으면 그것을 쓰고 /api/usage/limits 는 읽지 않는다 — 요청 거절 줄 포함', async () => {
    const spy = vi.fn(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = spy as unknown as typeof fetch;
    const item = {
      id: 'limits', level: 'warn', reason: 'throttled', fix: 'settings#limits',
      detail: { five_hour: { used_percentage: 62, resets_at: Date.now() + 3600e3, status: 'allowed' }, seven_day: null, observed_at: Date.now(), count_429_1h: 3, last_429_at: Date.now() },
    } as const;
    act(() => root.render(<MemoryRouter initialEntries={['/usage#limits']}><QuotaChip limits={item as never} /></MemoryRouter>));
    await flush();
    expect(spy).not.toHaveBeenCalled();
    expect(container.querySelector('.quota-chip')?.className).toContain('neutral');
    expect(container.querySelector('.quota-fly')?.textContent).toContain('ui:quota.throttled');
  });
});
