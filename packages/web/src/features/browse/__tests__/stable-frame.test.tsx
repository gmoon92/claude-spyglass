// @vitest-environment jsdom
/**
 * stable-frame.test.tsx — 세션 화면 두 표는 값이 오기 전과 온 뒤의 틀이 같다 (5.3.4)
 *
 * jsdom 은 크기를 재지 않으므로, 높이를 정하는 것(행 클래스·칸 수·줄 수)이 같은지로 본다.
 */
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestRow } from '../../../components/render/RequestRow';
import { useViewStore } from '../../../stores/view-store';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';
import { BrowseSidebar, type BrowseSidebarProps } from '../BrowseSidebar';
import { useProjectSessions, type ProjectSessions } from '../project-sessions';
import { FeedSkeletonRows } from '../skeleton-rows';
import type { SessionLike } from '../Sidebar';

const never = (): Promise<Response> => new Promise<Response>(() => {});
const ok = (data: unknown): Response => new Response(JSON.stringify({ success: true, data }));
const sess = (id: string, at: number): SessionLike => ({
  id, project_name: 'p', started_at: at, last_activity_at: at, ended_at: at, live_state: 'ended', first_human_prompt: { text: id },
});

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(never));
  localStorage.clear();
  useViewStore.setState({ views: new Map() });
  useSSEStore.setState({ ...initialSSEState });
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const sidebar = (props: Partial<BrowseSidebarProps>): Promise<void> =>
  act(async () => {
    root.render(<BrowseSidebar projects={[]} sessions={[]} selectedProject={null} selectedSession={null} {...props} />);
  });
const rows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('#browserSessionsBody > tr')];
/** 행의 뼈대 — 칸과 그 안의 줄. */
const frame = (row: Element): string[] =>
  [...row.children].map((td) => `${td.className}:${[...td.children].filter((c) => c.tagName === 'DIV').map((c) => c.className).join(',')}`);

describe('왼쪽 목록', () => {
  it('첫 응답 전 행은 값이 온 행과 칸·줄이 같고 화면 높이를 덮는다', async () => {
    await sidebar({ sessionsLoading: true });
    const waiting = rows();
    expect(waiting.length * 64).toBeGreaterThanOrEqual(window.innerHeight);
    const before = frame(waiting[0]!);
    await sidebar({ sessions: [sess('a', 1)] });
    expect(rows()).toHaveLength(1);
    expect(frame(rows()[0]!)).toEqual(before);
    expect(rows()[0]!.classList.contains('session-list-row')).toBe(true);
    expect(waiting[0]!.classList.contains('session-list-row')).toBe(true);
  });

  it('고른 프로젝트의 세션을 받는 중이면 「데이터 없음」·「세션 0개」 가 아니라 스켈레톤이다', async () => {
    await sidebar({ sessions: [sess('a', 1)], selectedProject: 'old', sessionsLoading: true });
    expect(host.querySelector('.sk-session-row')).not.toBeNull();
    expect(host.querySelector('.table-empty')).toBeNull();
    expect(host.querySelector('#sessionPaneHint')!.textContent).toBe('');
  });

  it('프로젝트 목록이 오기 전에도 고른 프로젝트가 선택 상자에 보인다', async () => {
    await sidebar({ selectedProject: 'p' });
    expect(host.querySelector('select')!.value).toBe('p');
    await sidebar({ selectedProject: 'p', projects: [{ project_name: 'p' }] });
    expect(host.querySelectorAll('option[value="p"]')).toHaveLength(1);
  });

  describe('컨텍스트 순', () => {
    const sessions = [sess('low', 2), sess('high', 1)];
    const order = (): Array<string | undefined> => rows().map((r) => r.dataset.sessionId);
    /** /context 의 답만 손으로 준다. 요청의 signal 이 끊기면 실제 fetch 처럼 실패한다. */
    const holdContext = (): { answer: (r: Response) => void } => {
      const held = { answer: (_: Response): void => {} };
      vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => (String(url).includes('/context')
        ? new Promise<Response>((done, fail) => {
            held.answer = done;
            init?.signal?.addEventListener('abort', () => fail(new Error('aborted')));
          })
        : never())));
      return held;
    };
    beforeEach(() => { localStorage.setItem('spyglass.sessions-sort-context', '1'); });

    it('값을 기다리는 동안 받은 목록을 최근 순으로 보여 세션을 열 수 있고, 값이 오면 한 번 줄 세운다', async () => {
      const ctx = holdContext();
      const onSelectSession = vi.fn();
      await sidebar({ sessions, onSelectSession });
      expect(host.querySelector('.sk-session-row')).toBeNull();
      expect(order()).toEqual(['low', 'high']);
      act(() => rows()[1]!.click());
      expect(onSelectSession).toHaveBeenCalledWith('high');
      await act(async () => { ctx.answer(ok({ low: { latest_pct: 0.1 }, high: { latest_pct: 0.9 } })); });
      expect(order()).toEqual(['high', 'low']);
    });

    it('답이 없으면 8초 뒤 요청을 끊고, 실패해도 최근 순 목록이 남는다', async () => {
      const limit = new AbortController();
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
      try {
        holdContext();
        await sidebar({ sessions });
        const call = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes('/context'))!;
        expect(timeout).toHaveBeenCalledWith(8000);
        expect(call[1]!.signal!.aborted).toBe(false);
        await act(async () => { limit.abort(); });
        expect(call[1]!.signal!.aborted).toBe(true);
        expect(order()).toEqual(['low', 'high']);
      } finally {
        timeout.mockRestore();
      }
    });
  });

  it('줄 높이는 내용이 없어도 지켜진다 — 빈 「한 일」 줄을 숨기지 않는다', () => {
    const css = readFileSync('assets/css/left-panel.css', 'utf8');
    expect(css).not.toMatch(/\.session-list-work:empty/);
    expect(css).toMatch(/\.session-list-work, \.session-list-meta \{[^}]*height: 1\.5em/);
    expect(css).toMatch(/\.sessions-list-body \{[^}]*scrollbar-gutter: stable/);
  });
});

describe('「모든 세션」 표', () => {
  it('스켈레톤 행의 칸이 요청 행과 같다(좁은 폭에서 숨는 열도 같이 숨는다)', async () => {
    const cells = (tr: Element): Array<string | null> => [...tr.children].map((td) => td.getAttribute('data-cell'));
    await act(async () => {
      root.render(<table><tbody><FeedSkeletonRows /><RequestRow r={{ id: 'r', type: 'response', session_id: 's' }} opts={{ showSession: true }} /></tbody></table>);
    });
    const all = [...host.querySelectorAll('tbody > tr')];
    expect(cells(all[0]!)).toEqual(cells(all.at(-1)!));
  });
});

describe('useProjectSessions', () => {
  it('첫 답 전에만 loading 이고, 다시 고르면 지난 목록이 첫 그림부터 있다', async () => {
    let seen: ProjectSessions[] = [];
    function Probe({ project }: { project: string | null }): null { seen.push(useProjectSessions(project, {}, 0)); return null; }
    const show = (project: string | null): Promise<void> => { seen = []; return act(async () => { root.render(<Probe project={project} />); }); };
    await show(null);
    expect(seen.at(-1)).toEqual({ rows: [], loading: false, failed: false, more: null });
    vi.stubGlobal('fetch', vi.fn(async () => ok([{ id: 'x' }])));
    await show('p');
    expect(seen[0]!.loading).toBe(true);
    expect(seen.at(-1)).toMatchObject({ rows: [{ id: 'x' }], loading: false });
    await show(null);
    vi.stubGlobal('fetch', vi.fn(never));
    await show('p');
    expect(seen[0]).toMatchObject({ rows: [{ id: 'x' }], loading: false });
  });
});
