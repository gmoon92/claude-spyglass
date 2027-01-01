/** 세션 화면을 서버가 답하기 전에 그린 첫 모습 — 빈 표·「데이터 없음」·ID 제목이 먼저 보이지 않는다 (5.3.4). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { SessionsLayout } from '../SessionsLayout';
import { rangeKey } from '../compute-range';
import { useAppStore } from '../../stores/app-store';
import { initialSSEState, useSSEStore } from '../../stores/sse-store';
import { useViewStore } from '../../stores/view-store';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  useViewStore.setState({ views: new Map() });
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default' });
  useSSEStore.setState({ ...initialSSEState });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });
const open = (path: string): Promise<void> =>
  act(async () => { root.render(<MemoryRouter initialEntries={[path]}><SessionsLayout /></MemoryRouter>); });

it('목록과 「모든 세션」 표가 둘 다 스켈레톤이다', async () => {
  await open('/sessions');
  expect(host.querySelectorAll('#browserSessionsBody .sk-session-row').length).toBeGreaterThan(4);
  expect(host.querySelectorAll('#requestsBody .sk-feed-row').length).toBeGreaterThan(4);
  expect(host.querySelector('.table-empty')).toBeNull();
});

it('상세 제목은 목록 행의 첫 입력을 먼저 쓴다', async () => {
  const id = 'abcd1234-0000-0000';
  useSSEStore.setState({
    sessions: [{ id, project_name: 'p', started_at: 1, ended_at: null, first_human_prompt: { text: '첫 입력 글' } }],
    sessionsRange: rangeKey({ type: 'preset', value: 'all' }),
  } as never);
  await open(`/sessions/${id}`);
  expect(host.querySelector('#chartSection')!.textContent).toContain('첫 입력 글');
});

it('앞의 턴을 받지 못하면 차트와 요청 건수가 불러오는 중에 머물지 않고 실패로 보이며, 거기서 다시 부른다', async () => {
  const turn = (n: number) => ({ turn_id: `t${n}`, turn_index: n, prompt: { id: `p${n}`, type: 'prompt', timestamp: n, model: 'm', context_tokens: n, window_max: 1_000 }, items: [], tool_calls: [], responses: [] });
  let broken = true;
  const reply = (body: unknown, status = 200): Promise<Response> => Promise.resolve(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', vi.fn((u: string) => {
    const { pathname, searchParams } = new URL(u, 'http://x');
    if (!pathname.endsWith('/turns')) return new Promise<Response>(() => {});
    if (searchParams.has('limit')) return reply({ data: [turn(3)], prologue: [], meta: { total: 3, auto_count: 0, truncated: true } });
    return broken ? reply({}, 500) : reply({ data: [turn(3), turn(2), turn(1)], prologue: [], meta: { total: 3, auto_count: 0, version: 'k.1' } });
  }));
  const settle = (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  useAppStore.setState({ detailTab: 'requests' });
  for (const spot of ['#chartSection', '.session-requests-count']) {
    broken = true;
    useViewStore.setState({ views: new Map() });
    await open('/sessions/s1');
    await settle();
    expect(host.querySelector('#contextGrowthChart')!.className).not.toContain('is-loading');
    expect(host.querySelector('.session-requests-count .sk')).toBeNull();
    broken = false;
    act(() => host.querySelector<HTMLElement>(`${spot} .load-failed-retry`)!.click());
    await settle();
    expect(host.querySelector('.load-failed')).toBeNull();
    expect(host.querySelector('.session-requests-count')!.textContent).not.toBe('');
    act(() => root.unmount());
    root = createRoot(host);
  }
  useAppStore.setState({ detailTab: 'log' });
});
