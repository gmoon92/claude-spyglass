/**
 * sessions-range-all.test.tsx — 세션 화면은 늘 「전체(보관 기간 안)」 로 읽는다 (5.2 4c-2 팀장 결정)
 *
 * 재현한 문제: 세션 화면에는 기간 단추가 없는데(시안), 목록·프로젝트·「모든 세션」 표가 홈 기간 단추(store activeRange)를 따랐다.
 *   홈에서 「오늘」 을 고르고 세션 화면으로 오면 보이지 않는 이유로 오늘 세션만 남았다.
 * 검증: store 기간이 「오늘」 이어도 /api/sessions·/api/projects·/api/requests 를 from/to 없이 읽는다.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { SessionsLayout } from '../SessionsLayout';
import { useAppStore } from '../../stores/app-store';
import { useSSEStore } from '../../stores/sse-store';

let urls: string[] = [];
const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

beforeAll(() => { (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  urls = [];
  globalThis.fetch = vi.fn(async (u: unknown) => {
    urls.push(String(u));
    return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
  }) as unknown as typeof fetch;
  // 홈에서 「오늘」 을 고른 상태.
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default', activeRange: { type: 'preset', value: 'today' } });
  useSSEStore.setState({ feed: [] } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  globalThis.fetch = realFetch;
});

const queriesOf = (path: string) =>
  urls.map((u) => new URL(u, 'http://x')).filter((u) => u.pathname === path).map((u) => u.searchParams);

describe('세션 화면 기간 — 홈 기간 단추를 따르지 않는다', () => {
  it('홈에서 「오늘」 을 골라도 세션 목록·프로젝트·모든 세션 표를 전체로 읽는다', async () => {
    await act(async () => { root.render(<MemoryRouter initialEntries={['/sessions']}><SessionsLayout /></MemoryRouter>); });
    await flush();
    for (const path of ['/api/sessions', '/api/projects', '/api/requests']) {
      const qs = queriesOf(path);
      expect([path, qs.length > 0]).toEqual([path, true]);
      for (const q of qs) expect([path, q.get('from'), q.get('to')]).toEqual([path, null, null]);
    }
  });
});
