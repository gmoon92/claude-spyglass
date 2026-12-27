/**
 * project-filter-wiring.test.tsx — 세션 화면의 프로젝트 선택이 목록·「모든 세션」 표를 좁히는지
 *
 * 5.2 4a-1·컨펌 K2: 홈은 늘 모든 프로젝트라 프로젝트 선택은 세션 화면(SessionsLayout)에만 있다. 홈 숫자 묶음
 *   (dashboard·stats/cache·usage/today)은 세션 화면에서 읽지 않는다 — 홈이 선택을 따르지 않는 것은 home-session-split.test.
 *
 * 재현한 문제: 프로젝트를 골라도 지표·요청 유형 도넛·캐시·최근 요청 표·타임라인은 모든 프로젝트 값이었다
 *   (fetchDashboard·fetchRequests·fetchCacheStats 가 project 를 보내지 않았다). 진입 때 최근 프로젝트를
 *   자동으로 골라, 필터를 걸면 대시보드가 늘 한 프로젝트로 좁혀지는 문제도 함께 막는다.
 *
 * 검증 핵심:
 *  - 미선택 = 모든 프로젝트 — project 없이 읽고, 진입해도 프로젝트를 자동으로 고르지 않는다.
 *  - 프로젝트를 고르면 dashboard·requests·stats/cache·사용량(daily·top)을 project 로 다시 읽는다
 *    (왼쪽 카드 3장은 5.0.0 에서 빼서 burn-rate·cache-trend·sessions/active 를 읽지 않는다). 세션 목록은 그대로 전체.
 *  - 실시간 행(SSE)도 그 프로젝트 세션만 표에 남는다.
 *  - 고른 프로젝트를 다시 누르거나 칩 ✕ 를 누르면 풀린다.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { SessionsLayout } from '../SessionsLayout';
import { useAppStore } from '../../stores/app-store';
import { useSSEStore } from '../../stores/sse-store';
import { projectFilterOf, projectSessionIds, filterRowsByProject } from '../../features/browse/project-filter';
import { GLOBAL_PROJECT_KEY } from '../../features/browse/Sidebar';

const NOW = Date.now();
const SESSIONS = [
  { id: 'a1', project_name: 'alpha', started_at: NOW - 5000, last_activity_at: NOW - 1000, total_tokens: 10 },
  { id: 'b1', project_name: 'beta', started_at: NOW - 5000, last_activity_at: NOW - 500, total_tokens: 20 },
];
const PROJECTS = [
  { project_name: 'alpha', total_tokens: 10, active_count: 0, session_count: 1 },
  { project_name: 'beta', total_tokens: 20, active_count: 0, session_count: 1 },
];
const req = (id: string, session: string) => ({ id, session_id: session, type: 'prompt', timestamp: NOW - 100, preview: id });

let urls: string[] = [];
const realFetch = globalThis.fetch;

function stubFetch(): void {
  globalThis.fetch = vi.fn(async (u: unknown) => {
    const url = String(u);
    urls.push(url);
    const project = new URL(url, 'http://x').searchParams.get('project');
    let data: unknown = [];
    if (url.includes('/api/projects')) data = PROJECTS;
    else if (url.includes('/api/sessions')) data = SESSIONS;
    else if (url.includes('/api/requests')) data = project === 'beta' ? [req('rb', 'b1')] : [req('ra', 'a1'), req('rb', 'b1')];
    else if (url.includes('/api/stats/cache')) data = { hitRate: 0, cacheReadTokens: 0, cacheCreationTokens: 0, savingsTokens: 0, savingsRate: 0 };
    return new Response(JSON.stringify({ success: true, data }), { status: 200 });
  }) as unknown as typeof fetch;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  urls = [];
  stubFetch();
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default', activeRange: 'all' as never });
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

const projectOf = (path: string) =>
  urls.filter((u) => new URL(u, 'http://x').pathname === path).map((u) => new URL(u, 'http://x').searchParams.get('project'));
const feedIds = () =>
  [...container.querySelectorAll('#feedBody tr[data-request-id]')].map((tr) => tr.getAttribute('data-request-id'));

/** 세션 목록 머리의 프로젝트 선택 상자(4c-1 — 프로젝트 표를 대신함)에서 고른다. '' = 모든 프로젝트. */
const pickProject = (value: string): void => {
  const sel = container.querySelector<HTMLSelectElement>('select.sessions-list-project')!;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, value);
  sel.dispatchEvent(new Event('change', { bubbles: true }));
};

describe('세션 화면 — 프로젝트 필터', () => {
  it('미선택이면 모든 프로젝트로 읽고, 진입해도 프로젝트를 자동으로 고르지 않는다 — 홈 숫자 묶음은 읽지 않는다', async () => {
    await act(async () => { root.render(<MemoryRouter initialEntries={['/sessions']}><SessionsLayout /></MemoryRouter>); });
    await flush();
    expect(useAppStore.getState().selectedProject).toBeNull();
    expect(projectOf('/api/requests')).toEqual([null]);
    for (const path of ['/api/dashboard', '/api/home/summary', '/api/stats/cache', '/api/usage/today', '/api/metrics/model-usage', '/api/metrics/burn-rate']) expect(projectOf(path)).toEqual([]);
    expect(feedIds()).toEqual(['ra', 'rb']);
    // 세션 목록은 모든 세션, 프로젝트 목록은 /api/projects
    expect(container.querySelectorAll('[data-session-id]').length).toBe(2);
    expect(container.querySelector('select.sessions-list-project option[value="beta"]')).not.toBeNull();
  });

  it('프로젝트를 고르면 「모든 세션」 표를 그 프로젝트로 다시 읽고, 실시간 행도 거른다', async () => {
    await act(async () => { root.render(<MemoryRouter initialEntries={['/sessions']}><SessionsLayout /></MemoryRouter>); });
    await flush();
    urls = [];
    act(() => pickProject('beta'));
    await flush();
    expect(useAppStore.getState().selectedProject).toBe('beta');
    expect(projectOf('/api/requests')).toContain('beta');
    // 홈 숫자 묶음은 이 화면에서 읽지 않는다(K2 — 홈은 프로젝트를 따르지 않는다).
    for (const path of ['/api/dashboard', '/api/home/summary', '/api/stats/cache', '/api/usage/today']) expect(projectOf(path)).toEqual([]);
    // 세션 목록 전체는 다시 읽지 않는다(왼쪽은 모든 세션에서 고른다)
    expect(urls.some((u) => new URL(u, 'http://x').pathname === '/api/sessions')).toBe(false);
    expect(feedIds()).toEqual(['rb']);
    // 다른 프로젝트의 실시간 행은 표에 들어오지 않는다
    act(() => { useSSEStore.setState({ feed: [req('live-a', 'a1'), req('live-b', 'b1')] } as never); });
    await flush();
    expect(feedIds()).toEqual(['live-b', 'rb']);
  });

  it('「모든 프로젝트」 를 고르면 풀린다', async () => {
    await act(async () => { root.render(<MemoryRouter initialEntries={['/sessions']}><SessionsLayout /></MemoryRouter>); });
    await flush();
    act(() => pickProject('alpha'));
    expect(useAppStore.getState().selectedProject).toBe('alpha');
    act(() => pickProject(''));
    expect(useAppStore.getState().selectedProject).toBeNull();
  });
});

describe('project-filter 순수 함수', () => {
  it('projectFilterOf — 미선택·메타 문서 가상 키는 모든 프로젝트(null)', () => {
    expect(projectFilterOf(null)).toBeNull();
    expect(projectFilterOf('')).toBeNull();
    expect(projectFilterOf(GLOBAL_PROJECT_KEY)).toBeNull();
    expect(projectFilterOf('p')).toBe('p');
  });

  it('projectSessionIds — 세션 목록의 그 프로젝트 + 시드 행 세션(별칭 이름 세션도 서버 시드로 들어온다)', () => {
    expect(projectSessionIds(null, SESSIONS, [])).toBeNull();
    const ids = projectSessionIds('alpha', SESSIONS, [{ session_id: 'old-name-session' }]);
    expect([...ids!].sort()).toEqual(['a1', 'old-name-session']);
  });

  it('filterRowsByProject — 필터가 없으면 같은 배열, 있으면 그 세션만', () => {
    const rows = [req('x', 'a1'), req('y', 'b1')];
    expect(filterRowsByProject(rows, null)).toBe(rows);
    expect(filterRowsByProject(rows, new Set(['b1'])).map((r) => r.id)).toEqual(['y']);
  });
});
