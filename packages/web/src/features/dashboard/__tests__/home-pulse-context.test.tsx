/**
 * home-pulse-context.test.tsx — 「지금 볼 것」 3행 「컨텍스트 70% 넘음」 (5.2 H9, 개발 주의 D5)
 *
 * 재현한 문제: 시안·기획(H9 살펴볼 세션 — 컨텍스트 70%↑)의 3행이 홈에 없었다.
 *
 * 단정:
 *  - 서버 단계(/api/sessions/context stage warn·critical)를 그대로 센다 — 웹에서 % 로 다시 판정하지 않는다
 *    (latest_pct 가 0.95 여도 stage 가 null 이면 세지 않는다).
 *  - 진행 중(활성) 세션만 — 활성 목록에 없는 세션의 값은 세지 않는다.
 *  - 판정할 값이 없으면(활성 세션 없음·측정 전·요청 실패) 줄이 없다. 가짜 0 을 보이지 않는다.
 *  - 누르면 가장 높은 세션을 연다. 3행 자리(막힌 곳 다음, 손볼 문서 앞).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HomePulse, contextHighCounts } from '../HomePulse';
import { ensureDom } from '../../../test-support/ensure-dom';

ensureDom();

describe('contextHighCounts — 서버 단계 그대로, 활성 세션만', () => {
  it('warn·critical 만 세고 가장 높은 세션을 고른다. 활성 밖·stage null(높은 % 여도)은 세지 않는다', () => {
    const ctx = {
      a: { stage: 'warn', latest_pct: 0.75 },
      b: { stage: 'critical', latest_pct: 0.9 },
      c: { stage: null, latest_pct: 0.95 },
      ended: { stage: 'critical', latest_pct: 0.99 },
    };
    expect(contextHighCounts(['a', 'b', 'c'], ctx)).toEqual({ contextHigh: 2, firstContextHigh: 'b' });
  });
  it('값이 하나도 없거나 응답이 없으면 null(모름) — 0 이 아니다', () => {
    expect(contextHighCounts(['a'], {})).toEqual({ contextHigh: null, firstContextHigh: null });
    expect(contextHighCounts(['a'], null)).toEqual({ contextHigh: null, firstContextHigh: null });
  });
  it('값은 있는데 넘은 세션이 없으면 진짜 0', () => {
    expect(contextHighCounts(['a'], { a: { stage: null, latest_pct: 0.3 } })).toEqual({ contextHigh: 0, firstContextHigh: null });
  });
});

const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;
let urls: string[] = [];
let active: unknown = [];
let ctxStatus = 200;
const CTX = { a: { stage: 'warn', latest_pct: 0.75 }, b: { stage: 'critical', latest_pct: 0.9 }, c: { stage: null, latest_pct: 0.95 } };

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  urls = [];
  active = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  ctxStatus = 200;
  globalThis.fetch = vi.fn(async (u: RequestInfo | URL) => {
    const url = String(u);
    urls.push(url);
    if (url.startsWith('/api/sessions/context')) {
      if (ctxStatus !== 200) return new Response('x', { status: ctxStatus });
      return new Response(JSON.stringify({ success: true, data: CTX }), { status: 200 });
    }
    let data: unknown = [];
    if (url.startsWith('/api/sessions/active')) data = active;
    if (url.startsWith('/api/friction')) data = { repeated_failures: [] };
    return new Response(JSON.stringify({ success: true, data }), { status: 200 });
  }) as unknown as typeof fetch;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

async function mount(onOpen = vi.fn()): Promise<typeof onOpen> {
  await act(async () => { root.render(<MemoryRouter><HomePulse onOpenSession={onOpen} /></MemoryRouter>); });
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return onOpen;
}

describe('HomePulse — 컨텍스트 70% 넘음 줄(H9)', () => {
  it('활성 세션 id 로 한 번 묻고, 넘은 세션 수를 3행에 — 누르면 가장 높은 세션을 연다', async () => {
    const onOpen = await mount();
    const ctxUrl = urls.find((u) => u.startsWith('/api/sessions/context'))!;
    expect(new URL(ctxUrl, 'http://x').searchParams.get('ids')).toBe('a,b,c');
    const rows = [...container.querySelectorAll('[data-pulse]')].map((r) => r.getAttribute('data-pulse'));
    expect(rows).toEqual(['active', 'blocked', 'context', 'docs']);
    const row = container.querySelector<HTMLButtonElement>('[data-pulse="context"]')!;
    expect(row.textContent).toContain('ui:home-pulse.context');
    expect(row.querySelector('.pulse-value')!.textContent).toBe('2');
    act(() => row.click());
    expect(onOpen).toHaveBeenCalledWith('b');
  });

  it('활성 세션이 없으면 묻지 않고 줄은 「—」 로 둔다', async () => {
    active = [];
    await mount();
    expect(urls.some((u) => u.startsWith('/api/sessions/context'))).toBe(false);
    expect(container.querySelector('[data-pulse="context"] .pulse-value')!.textContent).toBe('—');
  });

  it('컨텍스트 요청이 실패해도 줄은 남고 「—」 — 0 으로 보이지 않는다', async () => {
    ctxStatus = 500;
    await mount();
    expect(container.querySelector('[data-pulse="context"] .pulse-value')!.textContent).toBe('—');
    expect(container.querySelector('[data-pulse="active"]')).not.toBeNull();
  });
});
