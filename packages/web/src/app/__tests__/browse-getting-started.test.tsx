/**
 * 홈(BrowseLayout) — 서버가 받은 기록이 전혀 없으면 시작하기 3단계가 차트·최근 요청 자리를 대신한다(F07).
 * 기록이 한 번이라도 있으면 지금 홈 그대로.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { BrowseLayout } from '../BrowseLayout';
import { useSSEStore } from '../../stores/sse-store';
import { statusEnvelope } from '../../test-support/status-fixture';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
type Item = { id: string; detail: Record<string, unknown> };
function statusBody(hasRecords: boolean): unknown {
  const env = statusEnvelope();
  for (const i of env.data.items as Item[]) {
    if (i.id === 'hooks') i.detail.lastEventAt = hasRecords ? 1 : null;
    if (i.id === 'proxy') i.detail.lastRequestAt = hasRecords ? 1 : null;
  }
  return env;
}
let container: HTMLDivElement;
let root: Root;
let hasRecords = false;

beforeEach(() => {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/status')) return json(statusBody(hasRecords));
    return json({ success: true, data: [] });
  }) as unknown as typeof fetch;
  useSSEStore.setState({ sessions: [], feed: [] } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

async function mount(): Promise<void> {
  await act(async () => { root.render(<MemoryRouter initialEntries={['/']}><BrowseLayout /></MemoryRouter>); });
  for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
}

describe('홈 시작하기', () => {
  it('기록이 전혀 없으면 시작하기가 보이고 차트·최근 요청은 숨긴다', async () => {
    hasRecords = false;
    await mount();
    expect(container.querySelector('.getting-started')).not.toBeNull();
    expect(container.querySelector('[data-testid="browse-main"]')?.className).toContain('right-panel--setup');
  });
  it('시작하기 상태에서는 지금 볼 것(활동 중·막힌 곳·손볼 문서 0 줄)을 그리지 않는다(F2)', async () => {
    hasRecords = false;
    await mount();
    expect(container.querySelector('.getting-started')).not.toBeNull();
    expect(container.querySelector('.home-pulse')).toBeNull();
    expect(container.querySelector('[data-home-primary]')).toBeNull();
  });
  it('첫 기록이 들어와 시작하기가 사라지면 상단 줄 상태를 서버 캐시 없이 바로 다시 읽는다(F3 — 띠와 상단 줄 어긋남)', async () => {
    hasRecords = false;
    await mount();
    expect(container.querySelector('.getting-started')).not.toBeNull();
    const fresh = (): number => (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .filter(([u]) => String(u).includes('/api/status?fresh=1')).length;
    expect(fresh()).toBe(0);
    await act(async () => { useSSEStore.setState({ sessions: [{ id: 's-new', project_name: 'p', started_at: Date.now(), ended_at: null }] } as never); });
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
    expect(container.querySelector('.getting-started')).toBeNull();
    expect(fresh()).toBeGreaterThan(0);
  });
  it('첫 기록 띠를 [닫기]로 닫으면 초점이 body 로 빠지지 않고 홈 첫 카드로 간다(F5)', async () => {
    hasRecords = false;
    await mount();
    await act(async () => { useSSEStore.setState({ sessions: [{ id: 's-new', project_name: 'p', started_at: Date.now(), ended_at: null }] } as never); });
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
    const close = container.querySelector<HTMLButtonElement>('.notice .notice-close');
    if (!close) throw new Error('first-record notice not found');
    close.focus();
    await act(async () => { close.click(); });
    expect(container.querySelector('.notice .notice-close')).toBeNull();
    const home = container.querySelector('[data-home-primary]');
    expect(home).not.toBeNull();
    expect(document.activeElement).toBe(home);
  });
  it('첫 기록 세션이 SSE 로 오면 지금 볼 것이 1분을 기다리지 않고 활동 중을 다시 읽는다(F4)', async () => {
    hasRecords = true;
    await mount();
    const calls = (): number => (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .filter(([u]) => String(u).includes('/api/sessions/active')).length;
    const before = calls();
    await act(async () => { useSSEStore.setState({ sessions: [{ id: 's-new', project_name: 'p', started_at: Date.now(), ended_at: null }] } as never); });
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
    expect(calls()).toBeGreaterThan(before);
  });
  it('기록이 있으면 지금 홈 그대로', async () => {
    hasRecords = true;
    await mount();
    expect(container.querySelector('.getting-started')).toBeNull();
    expect(container.querySelector('[data-testid="browse-main"]')?.className).toBe('right-panel');
  });
});
