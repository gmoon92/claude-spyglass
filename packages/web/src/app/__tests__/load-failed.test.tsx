/**
 * load-failed.test.tsx — API 실패와 실제 0건 구분 회귀 테스트 (ops #15)
 *
 * 재현한 문제:
 *  - API 5xx·타임아웃이 나도 빈 표, "데이터 없음 / 활동 없음" 카드만 보여 실제 0건과 구분되지 않았다.
 *    (fetcher 가 실패를 빈 배열·null 로 바꿔 돌려주고, 활성 세션 카드는 실패를 "0개" 로 합성했다.)
 *
 * 검증 핵심:
 *  - fetchRequestsResult / fetchAllSessionsResult: 실패는 failed=true, 정상 0건은 false.
 *  - useObsCards: 실패한 카드만 failed, 활성 세션 카드는 실패를 0개로 만들지 않는다.
 *  - LoadFailed: "불러오기 실패" + [다시 시도](onRetry).
 *  - 세션 목록·통계 카드: 실패면 "없음" 대신 LoadFailed 를 그린다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../test-support/ensure-dom';
import { fetchAllSessionsResult, fetchRequestsResult } from '../../api/fetchers';
import { LoadFailed } from '../../components/LoadFailed';
import { SessionList } from '../../features/browse/Sidebar';
import { useObsCards, type ObsCardsState } from '../../features/browse/use-obs-cards';
import { BurnRateCard, CacheHealthCard, LivePulseCard } from '../../features/dashboard/ObsPanel';
import koUi from '../../../locales/ko/ui.json';
import enUi from '../../../locales/en/ui.json';
import jaUi from '../../../locales/ja/ui.json';
import zhUi from '../../../locales/zh/ui.json';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const respond = (status: number, body: unknown) =>
  (globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch);

describe('fetchers — 실패와 0건', () => {
  it('요청 목록: 정상 0건은 failed=false, 5xx 는 true', async () => {
    respond(200, { success: true, data: [] });
    expect(await fetchRequestsResult({})).toEqual({ rows: [], failed: false });
    respond(503, { success: false });
    expect(await fetchRequestsResult({})).toEqual({ rows: [], failed: true });
  });
  it('세션 목록: 네트워크 예외는 failed=true', async () => {
    globalThis.fetch = vi.fn(async () => { throw new TypeError('network'); }) as unknown as typeof fetch;
    expect((await fetchAllSessionsResult({})).failed).toBe(true);
    respond(200, { success: true, data: [] });
    expect(await fetchAllSessionsResult({})).toEqual({ rows: [], failed: false });
  });
});

describe('LoadFailed', () => {
  it('문구와 다시 시도 버튼', () => {
    let n = 0;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(createElement(LoadFailed, { onRetry: () => { n += 1; } })));
    expect(container.textContent).toContain('ui:load-failed.message');
    act(() => container.querySelector<HTMLButtonElement>('button')!.click());
    expect(n).toBe(1);
    act(() => root.unmount());
    container.remove();
  });
});

describe('세션 목록 — 실패와 0건', () => {
  it('실패하면 "세션 없음" 대신 불러오기 실패', () => {
    const html = renderToStaticMarkup(
      <table><tbody><SessionList sessions={[]} selectedProject="p" selectedSession={null} loadFailed onRetry={() => {}} /></tbody></table>,
    );
    expect(html).toContain('ui:load-failed.message');
    expect(html).not.toContain('ui:left-panel.no-data');
  });
  it('정상 0건은 그대로 "세션 없음"', () => {
    const html = renderToStaticMarkup(
      <table><tbody><SessionList sessions={[]} selectedProject="p" selectedSession={null} /></tbody></table>,
    );
    expect(html).toContain('ui:left-panel.no-data');
  });
});

describe('통계 카드 — 실패와 0건', () => {
  it('failed 면 카드마다 불러오기 실패', () => {
    for (const html of [
      renderToStaticMarkup(<BurnRateCard payload={null} failed />),
      renderToStaticMarkup(<CacheHealthCard payload={null} failed />),
      renderToStaticMarkup(<LivePulseCard payload={null} failed />),
    ]) {
      expect(html).toContain('ui:load-failed.message');
    }
    expect(renderToStaticMarkup(<LivePulseCard payload={null} />)).toContain('ui:obs-panel.no-activity');
  });

  describe('useObsCards', () => {
    let container: HTMLElement;
    let root: Root;
    let state: ObsCardsState;
    function Probe() { state = useObsCards({ intervalMs: 0 }); return null; }
    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });
    afterEach(() => { act(() => root.unmount()); container.remove(); });
    const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };

    it('활성 세션 조회가 실패하면 0개가 아니라 실패로 둔다', async () => {
      globalThis.fetch = vi.fn(async (u: unknown) => String(u).includes('/api/sessions/active')
        ? new Response('x', { status: 500 })
        : new Response(JSON.stringify({ success: true, data: { buckets: [] } }), { status: 200 })) as unknown as typeof fetch;
      await act(async () => { root.render(createElement(Probe)); });
      await flush();
      expect(state.livePulse).toBeNull();
      expect(state.failed).toEqual({ burnRate: false, cacheHealth: false, livePulse: true });
    });

    it('정상 0개는 실패가 아니다', async () => {
      respond(200, { success: true, data: [] });
      await act(async () => { root.render(createElement(Probe)); });
      await flush();
      expect(state.livePulse?.active_count).toBe(0);
      expect(state.failed.livePulse).toBe(false);
    });
  });
});

describe('문구 — 4개 언어', () => {
  it.each([['ko', koUi], ['en', enUi], ['ja', jaUi], ['zh', zhUi]] as const)('%s', (_l, ui) => {
    const g = (ui as any)['load-failed'];
    for (const k of ['message', 'retry', 'tip']) expect(g?.[k], k).toBeTruthy();
  });
});

describe('세션 상세 — 첫 조회 실패', () => {
  it('빈 상세 대신 불러오기 실패', async () => {
    const { SessionDetailContainer } = await import('../../features/session-detail/SessionDetailContainer');
    globalThis.fetch = vi.fn(async () => new Response('down', { status: 503 })) as unknown as typeof fetch;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(createElement(SessionDetailContainer, { sessionId: 'sx' })); });
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
    expect(container.querySelector('.detail-load-failed')?.textContent).toContain('ui:load-failed.message');
    act(() => root.unmount());
    container.remove();
  });
});

