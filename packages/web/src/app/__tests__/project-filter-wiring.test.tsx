/**
 * project-filter-wiring.test.tsx — 프로젝트 선택이 대시보드 전체에 걸리는지 (프로젝트 선택 전체 적용)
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
import { BrowseLayout } from '../BrowseLayout';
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
    if (url.includes('/api/dashboard')) data = {
      project,
      summary: { totalSessions: project ? 1 : 2, totalRequests: 0, totalTokens: 0, activeSessions: 0, avgDurationMs: null, p95DurationMs: null, errorRate: null },
      requests: null, projects: PROJECTS, types: [], tools: [], active: [], sessions: {},
    };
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

describe('BrowseLayout — 프로젝트 필터', () => {
  it('미선택이면 모든 프로젝트로 읽고, 진입해도 프로젝트를 자동으로 고르지 않는다', async () => {
    await act(async () => { root.render(<BrowseLayout />); });
    await flush();
    expect(useAppStore.getState().selectedProject).toBeNull();
    expect(projectOf('/api/dashboard')).toEqual([null]);
    expect(projectOf('/api/requests')).toEqual([null]);
    // 왼쪽 관측 카드 3장을 5.0.0 에서 뺐다 — 그 API 를 읽지 않는다.
    expect(projectOf('/api/metrics/burn-rate')).toEqual([]);
    expect(feedIds()).toEqual(['ra', 'rb']);
    // 세션 목록은 모든 세션
    expect(container.querySelectorAll('[data-session-id]').length).toBe(2);
  });

  it('프로젝트를 고르면 dashboard·requests·stats/cache 를 그 프로젝트로 다시 읽고, 실시간 행도 거른다', async () => {
    await act(async () => { root.render(<BrowseLayout />); });
    await flush();
    urls = [];
    act(() => {
      container.querySelector<HTMLElement>('[data-project="beta"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush();
    expect(useAppStore.getState().selectedProject).toBe('beta');
    expect(projectOf('/api/dashboard')).toContain('beta');
    expect(projectOf('/api/requests')).toContain('beta');
    expect(projectOf('/api/stats/cache')).toContain('beta');
    // 홈 일별 카드(5.0 F05·AS-13)는 /api/usage/today 하나로 사용량·평소 대비·14일·비싼 세션을 받는다 — 프로젝트를 따른다.
    expect(projectOf('/api/usage/today')).toContain('beta');
    // 왼쪽 카드 3장(토큰·캐시 적중률·활성)은 5.0.0 에서 뺐다 — 읽지 않는다.
    for (const path of ['/api/metrics/burn-rate', '/api/metrics/cache-trend', '/api/sessions/active']) expect(projectOf(path)).toEqual([]);
    // 세션 목록 전체는 다시 읽지 않는다(왼쪽은 모든 세션에서 고른다)
    expect(urls.some((u) => new URL(u, 'http://x').pathname === '/api/sessions')).toBe(false);
    expect(feedIds()).toEqual(['rb']);
    // 다른 프로젝트의 실시간 행은 표에 들어오지 않는다
    act(() => { useSSEStore.setState({ feed: [req('live-a', 'a1'), req('live-b', 'b1')] } as never); });
    await flush();
    expect(feedIds()).toEqual(['live-b', 'rb']);
    // 칩이 보이고 ✕ 로 풀린다
    expect(container.querySelector('.chart-scope')).toBeTruthy();
    act(() => { container.querySelector<HTMLElement>('.chart-scope-clear')!.click(); });
    await flush();
    expect(useAppStore.getState().selectedProject).toBeNull();
    expect(container.querySelector('.chart-scope')).toBeNull();
  });

  it('고른 프로젝트를 다시 누르면 풀린다', async () => {
    await act(async () => { root.render(<BrowseLayout />); });
    await flush();
    const click = () => act(() => {
      container.querySelector<HTMLElement>('[data-project="alpha"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    click();
    expect(useAppStore.getState().selectedProject).toBe('alpha');
    click();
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
