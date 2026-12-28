/**
 * views-reopen.test.tsx — 한 번 본 세션·목록·문서 건강을 다시 열면 서버가 답하기 전에 지난 값이 보인다 (5.3.2)
 *
 * 서버가 멈춘 상태(영영 답하지 않는 fetch)로 다시 열어, 첫 그림에 지난 값이 있는지 본다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { useSessionDetail, type UseSessionDetailResult } from '../../features/session-detail/use-session-detail';
import { useProjectSessions } from '../../features/browse/project-sessions';
import { useSessionBatch } from '../../features/browse/use-session-batch';
import { useDocsHealth, type DocsHealthState } from '../../lib/docs-health-api';
import { useDocsFlow, type DocsFlowState } from '../../features/docs-health/flow/use-docs-flow';
import { useSessionSummary } from '../../lib/session-summary-api';
import { initialSSEState, useSSEStore } from '../../stores/sse-store';
import { useViewStore } from '../../stores/view-store';
import type { ActiveRange } from '../../stores/app-store';
import { KeepScreens } from '../KeepScreens';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { useProjects } from '../browse/use-projects';
import { useFeedSeed } from '../browse/use-feed-seed';
import { useSessionsSeed } from '../browse/use-sessions-seed';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TODAY = { type: 'preset', value: 'today' } as ActiveRange;
let root: Root;
let reply: (url: string) => unknown;
/** 첫 그림부터 차례로 — 다시 열었을 때 [0] 이 누른 직후 보이는 값이다. */
let seen: unknown[] = [];

function show(hook: () => unknown): Promise<void> {
  function Probe(): null { seen.push(hook()); return null; }
  seen = [];
  return act(async () => { root.render(<Probe />); });
}
/** 다른 화면에 갔다가 서버가 멈춘 채 다시 연다. */
async function reopenStalled(hook: () => unknown): Promise<void> {
  act(() => root.render(null));
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  await show(hook);
}
const last = <T,>(): T => seen.at(-1) as T;

beforeEach(() => {
  useSSEStore.setState({ ...initialSSEState });
  vi.stubGlobal('fetch', vi.fn(async (u: string) => new Response(JSON.stringify({ success: true, data: reply(String(u)) }))));
  root = createRoot(document.createElement('div'));
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const turn = (id: string): unknown => ({ turn_id: id, turn_index: 1, tool_calls: [], responses: [], prompt: { id: `p-${id}`, payload: 'x' } });

describe('다시 열기', () => {
  it('세션 상세 — 지난 턴이 바로 보이고 지난 값임을 알리며, 처음 보는 세션은 불러오는 중이다', async () => {
    reply = () => [turn('t1')];
    const a = (): UseSessionDetailResult => useSessionDetail('A');
    await show(a);
    expect(last<UseSessionDetailResult>()).toMatchObject({ loading: false, old: false });
    await reopenStalled(a);
    const first = seen[0] as UseSessionDetailResult;
    expect(first.turns.map((t) => t.turn_id)).toEqual(['t1']);
    expect(first).toMatchObject({ loading: false, loadFailed: false, old: true });
    await show(() => useSessionDetail('B'));
    expect(seen[0]).toMatchObject({ turns: [], loading: true, old: false });
  });

  it('세션 상세 — 다시 받기가 실패해도 지난 턴을 지우지 않는다', async () => {
    reply = () => [turn('t1')];
    const a = (): UseSessionDetailResult => useSessionDetail('A');
    await show(a);
    act(() => root.render(null));
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    await show(a);
    expect(last<UseSessionDetailResult>().turns).toHaveLength(1);
    expect(last<UseSessionDetailResult>()).toMatchObject({ loadFailed: false, old: true });
  });

  it('사실 줄·칩·프로젝트·「모든 세션」 표도 바로 보인다', async () => {
    const hooks: Array<[() => unknown, unknown, (v: unknown) => boolean]> = [
      [() => useSessionBatch('/api/sessions/context', ['A']), { A: { latest_pct: 0.5 } }, (v) => (v as { A?: unknown }).A !== undefined],
      [() => useProjects(null, 0).projects, [{ project_name: 'p' }], (v) => (v as unknown[]).length === 1],
      [() => useFeedSeed({ activeRange: null, sseResyncs: 0, projectFilter: null, enabled: true }).seedRequests, [{ id: 'r1' }], (v) => (v as unknown[]).length === 1],
    ];
    for (const [hook, data, ok] of hooks) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data }))));
      await show(hook);
      expect(ok(last()), JSON.stringify(data)).toBe(true);
      await reopenStalled(hook);
      expect(ok(seen[0]), JSON.stringify(data)).toBe(true);
    }
  });

  it('프로젝트별 표는 다른 프로젝트의 지난 행을 보이지 않는다', async () => {
    reply = () => [{ id: 'r1' }];
    const rows = (p: string | null) => () => useFeedSeed({ activeRange: null, sseResyncs: 0, projectFilter: p, enabled: true }).seedRequests;
    await show(rows('a'));
    await reopenStalled(rows('b'));
    expect(last()).toEqual([]);
  });
});

describe('홈과 세션 화면이 나눠 쓰는 목록', () => {
  const ids = (): string[] => useSSEStore.getState().sessions.map((s) => String((s as { id?: unknown }).id));
  it('홈에서 「오늘」 을 보다 세션 화면을 열면 오늘 세션을 전체인 것처럼 보이지 않고, 돌아오면 지난 목록이 바로 보인다', async () => {
    reply = () => [{ id: 'today-1' }];
    const home = () => useSessionsSeed(TODAY, 'home');
    const all = () => useSessionsSeed(null, 'sessions');
    await show(home);
    expect(ids()).toEqual(['today-1']);
    await reopenStalled(all);
    expect(ids()).toEqual([]);
    expect(last()).toMatchObject({ sessionsLoading: true });
    await reopenStalled(home);
    expect(ids()).toEqual(['today-1']);
    expect(last()).toMatchObject({ sessionsLoading: false });
  });
});

describe('답이 오기 전에 떠난 목록', () => {
  let answers: Array<{ url: string; signal: AbortSignal; send: (data: unknown) => Promise<void> }> = [];
  beforeEach(() => {
    answers = [];
    useViewStore.setState({ views: new Map() });
    useSSEStore.setState({ resyncs: 1 }); // 앞 시험이 답 없이 남긴 읽기를 이어 쓰지 않는다
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
      const signal = init.signal!;
      signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
      answers.push({ url: String(url), signal, send: (data) => act(async () => {
        resolve(new Response(JSON.stringify({ success: true, data })));
        await new Promise((f) => setTimeout(f, 0));
      }) });
    })));
  });
  afterEach(async () => { for (const a of answers) await a.send([]); });
  const leave = () => act(() => root.render(null));

  it('「모든 세션」 표 — 다시 열면 첫 그림부터 그 답이고, 답 전에 돌아오면 읽던 것을 이어 쓴다', async () => {
    const feed = () => useFeedSeed({ activeRange: null, sseResyncs: 0, projectFilter: null, enabled: true });
    await show(feed);
    leave();
    await show(feed);
    expect(answers).toHaveLength(1);
    leave();
    await answers[0]!.send([{ id: 'r1' }]);
    await show(feed);
    expect(seen[0]).toMatchObject({ feedLoading: false, seedRequests: [{ id: 'r1' }] });
  });

  it('왼쪽 목록 — 기간이 다른 홈으로 떠나도 끊기지 않고, 홈의 목록을 덮지도 않는다', async () => {
    const shown = () => useSSEStore.getState().sessions.map((s) => String((s as { id?: unknown }).id));
    await show(() => useSessionsSeed(null, 'sessions'));
    leave();
    await show(() => useSessionsSeed(TODAY, 'home'));
    await answers[1]!.send([{ id: 'today-1' }]);
    await answers[0]!.send([{ id: 'all-1' }]);
    expect(shown()).toEqual(['today-1']);
    leave();
    await show(() => useSessionsSeed(null, 'sessions'));
    expect(shown()).toEqual(['all-1']);
    expect(last()).toMatchObject({ sessionsLoading: false });
  });

  it('고른 프로젝트의 목록 — 다시 열면 첫 그림부터 그 답이다', async () => {
    const mine = () => useProjectSessions('p', {}, 0);
    await show(mine);
    leave();
    await answers[0]!.send([{ id: 'p-1' }]);
    await show(mine);
    expect(seen[0]).toMatchObject({ loading: false, rows: [{ id: 'p-1' }] });
  });

  it('프로젝트 목록 — 세션 화면이 받던 것을 문서 건강이 이어 쓰고, 떠난 뒤 온 실패는 「없음」으로 보이지 않는다', async () => {
    const projects = () => useProjects(null, 1);
    await show(projects);
    leave();
    await show(projects);
    expect(answers).toHaveLength(1);
    leave();
    await answers[0]!.send([]);
    await show(projects);
    expect(seen[0]).toMatchObject({ projectsLoading: true });
    leave();
    await answers[1]!.send([{ project_name: 'p' }]);
    await show(projects);
    expect(seen[0]).toMatchObject({ projectsLoading: false, projects: [{ project_name: 'p' }] });
  });

  it('문서 표의 실제 모델 — 떠난 뒤 온 답을 받아 둔다', async () => {
    await act(async () => { root.render(<MemoryRouter initialEntries={['/docs']}><MetaDocsLayout /></MemoryRouter>); });
    leave();
    const models = answers.filter((a) => a.url.includes('/api/stats/subagents'));
    expect(models.map((a) => a.signal.aborted)).toEqual([false]);
    const rows = [{ agent_type: 'dev', model: 'm', runs: 1 }];
    await models[0]!.send(rows);
    const kept = [...useViewStore.getState().views].filter(([key]) => key.includes('subagents')).map(([, v]) => v.value);
    expect(kept).toEqual([rows]);
  });

  it('문서 건강 — 숨은 동안 온 답이 다시 보이는 첫 그림부터 보이고, 숨은 동안 다시 묻지 않는다', async () => {
    let go!: NavigateFunction;
    function Docs(): null { seen.push(useDocsHealth({ from: 1, to: 2 }, 'left').status); return null; }
    const SCREENS = [['docs', <Docs />], ['other', null]] as const;
    function Two(): ReactElement {
      go = useNavigate();
      const location = useLocation();
      return <KeepScreens screens={SCREENS} current={location.pathname === '/other' ? 'other' : 'docs'} location={location} fallback={null} />;
    }
    seen = [];
    await act(async () => { root.render(<MemoryRouter><Two /></MemoryRouter>); });
    expect(last()).toBe('loading');
    await act(async () => { go('/other'); });
    await answers[0]!.send({ range: { from: 1, to: 2 }, rules: [], rule_hits: [], rule_summary: {} });
    expect(answers).toHaveLength(1);
    seen = [];
    await act(async () => { go('/'); });
    expect(new Set(seen)).toEqual(new Set(['ready']));
  });

  it('새 세션을 알리는 신호로 다시 읽다 실패해도 보던 목록을 지우지 않는다', async () => {
    const list = () => useSessionsSeed(null, 'sessions');
    await show(list);
    await answers[0]!.send([{ id: 's-1' }]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    await act(async () => { useSSEStore.setState({ needsSessionsRefetch: true }); await new Promise((f) => setTimeout(f, 0)); });
    expect(useSSEStore.getState()).toMatchObject({ sessions: [{ id: 's-1' }], needsSessionsRefetch: false });
  });
});

describe('문서 건강', () => {
  it('기간 끝(ms)이 달라져도 같은 이름의 기간이면 지난 값이 바로 보이고, 다른 기간이면 계산 중이다', async () => {
    reply = () => ({ range: { from: 1, to: 2 }, rules: [], rule_hits: [], rule_summary: {} });
    await show(() => useDocsHealth({ from: 1, to: 1_000 }, '7d'));
    expect(last<DocsHealthState>().status).toBe('ready');
    await reopenStalled(() => useDocsHealth({ from: 5, to: 9_000 }, '7d'));
    expect(seen[0]).toMatchObject({ status: 'ready', refreshing: true });
    await reopenStalled(() => useDocsHealth({ from: 5, to: 9_000 }, '30d'));
    expect(seen[0]).toMatchObject({ status: 'loading', data: null });
  });

  it('연계 흐름도 지난 값이 바로 보이고, 다른 기간·프로젝트의 것은 보이지 않는다', async () => {
    reply = () => ({ range: { from: 1, to: 2 }, nodes: [], edges: [], dropped: [], unknown_turns: 0 });
    await show(() => useDocsFlow({ from: 1, to: 1_000, project: null }, true, '7d'));
    expect(last<DocsFlowState>().status).toBe('ready');
    await reopenStalled(() => useDocsFlow({ from: 5, to: 9_000, project: null }, true, '7d'));
    expect(seen[0]).toMatchObject({ status: 'ready' });
    await reopenStalled(() => useDocsFlow({ from: 5, to: 9_000, project: null }, true, '30d'));
    expect(seen[0]).toMatchObject({ status: 'loading', data: null });
    await reopenStalled(() => useDocsFlow({ from: 5, to: 9_000, project: 'p' }, true, '7d'));
    expect(seen[0]).toMatchObject({ status: 'loading', data: null });
  });
});

it('사실 줄 — 다른 세션의 값을 보이지 않는다', async () => {
  reply = () => ({ session: { id: 'A' } });
  await show(() => useSessionSummary('A', 0));
  await reopenStalled(() => useSessionSummary('B', 0));
  expect(last()).toBeNull();
});
