/** 한 번 열 때·기간을 바꿀 때 같은 것을 두 번 묻지 않는다 (5.4.3). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { HomeLayout } from '../HomeLayout';
import { SessionsLayout } from '../SessionsLayout';
import { useAppStore } from '../../stores/app-store';
import { initialSSEState, useSSEStore } from '../../stores/sse-store';
import { useViewStore } from '../../stores/view-store';

const ID = 'abcd1234-0000-0000';
const session = (id: string, ended: number | null) => ({ id, project_name: 'p', started_at: 1, ended_at: ended, last_activity_at: 1 });
const turn = (n: number) => ({ turn_id: `t${n}`, turn_index: n, started_at: n, prompt: null, tool_calls: [], responses: [], items: [], summary: {} });
let host: HTMLDivElement;
let root: Root;
let asked: string[] = [];
let turns = 2;
const count = (path: string): number => asked.filter((u) => u.split('?')[0] === path).length;

/** 기간을 주면 세션이 적다. 턴은 다른 답보다 늦게 온다. */
async function answer(url: string): Promise<Response> {
  asked.push(url);
  const [path, query = ''] = url.split('?');
  let data: unknown = [];
  if (path === '/api/sessions') data = query.includes('from=') ? [session('a', null)] : [session('a', null), session('b', null), session('c', 2)];
  if (path === `/api/sessions/${ID}/turns`) {
    await new Promise((done) => setTimeout(done, 20));
    data = Array.from({ length: turns }, (_, i) => turn(i + 1));
  }
  if (path === `/api/sessions/${ID}` || path === `/api/sessions/${ID}/summary`) data = { id: ID, tokens: {} };
  return new Response(JSON.stringify({ success: true, data }));
}
const settle = (): Promise<void> => act(async () => { await new Promise((done) => setTimeout(done, 80)); });

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn((u: string) => answer(String(u))));
  asked = [];
  turns = 2;
  useViewStore.setState({ views: new Map() });
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default', activeRange: { type: 'preset', value: 'today' } } as never);
  useSSEStore.setState({ ...initialSSEState });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });
const open = async (path: string, screen: ReactElement): Promise<void> => {
  await act(async () => { root.render(<MemoryRouter initialEntries={[path]}>{screen}</MemoryRouter>); });
  await settle();
};

it('세션을 열면 세션마다 한 번씩만 묻는다', async () => {
  await open(`/sessions/${ID}`, <SessionsLayout />);
  const own = asked.filter((u) => u.includes(ID)).map((u) => u.split('?')[0]);
  expect(own.filter((p) => p.startsWith('/api/sessions/')).length).toBeGreaterThan(3);
  expect(own.filter((p, i) => own.indexOf(p) !== i)).toEqual([]);
});

it('홈의 기간을 바꿔도 「지금 볼 것」은 다시 읽지 않는다', async () => {
  await open('/', <HomeLayout />);
  expect(count('/api/sessions/active')).toBe(1);
  await act(async () => { useAppStore.setState({ activeRange: { type: 'preset', value: 'all' } } as never); });
  await settle();
  expect(count('/api/sessions')).toBe(2);
  expect(count('/api/sessions/active')).toBe(1);
});

it('기간을 바꾼 뒤에도 세션이 새로 열리면 「지금 볼 것」을 바로 다시 읽는다', async () => {
  await open('/', <HomeLayout />);
  await act(async () => { useAppStore.setState({ activeRange: { type: 'preset', value: 'all' } } as never); });
  await settle();
  await act(async () => { useSSEStore.getState().applySessionUpdate({ session_id: 'c', action: 'started' } as never); });
  await settle();
  expect(count('/api/sessions/active')).toBe(2);
});

it('열어 둔 세션에 새 턴이 쌓이면 사용량을 다시 읽는다', async () => {
  await open(`/sessions/${ID}`, <SessionsLayout />);
  turns = 3;
  await act(async () => { useSSEStore.getState().markResync(); });
  await settle();
  expect(count(`/api/sessions/${ID}/summary`)).toBe(2);
  expect(count(`/api/sessions/${ID}/subagent-usage`)).toBe(2);
});
