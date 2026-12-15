// @vitest-environment jsdom
/** 대시보드 응답 순서 회귀 검사. fetcher 대역 → useDashboardData → useFeedRows → 표 행. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useDashboardData } from '../use-dashboard-data';
import { useFeedRows } from '../use-feed-rows';

const api = vi.hoisted(() => ({
  fetchDashboard: vi.fn(),
  fetchRequestsResult: vi.fn(),
  fetchCacheStats: vi.fn(),
}));
vi.mock('../../../api/fetchers', () => api);
vi.mock('../../../features/dashboard/metrics-fetchers', () => ({ fetchModelUsage: async () => [] }));

function pending() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const feed = (id: string) => ({ rows: [{ id, session_id: id, type: 'prompt' }], failed: false });

function Probe({ project, sync, stats, feed: withFeed }: { project: string | null; sync: number; stats?: boolean; feed?: boolean }) {
  const data = useDashboardData({
    activeRange: null, projectFilter: project, sseResyncs: sync, feedHeadId: '', detailActive: false, stats, feed: withFeed,
  });
  const { filteredFeedRows } = useFeedRows({
    ...data, projectFilter: project, feed: [], sidebarSessions: [], feedFilter: 'all', searchQuery: '',
  });
  return <>
    <table data-failed={data.feedLoadFailed}><tbody>
      {filteredFeedRows.map(({ id }) => <tr key={String(id)}><td>{String(id)}</td></tr>)}
    </tbody></table>
    <output>{JSON.stringify([data.summary, data.cacheStats])}</output>
  </>;
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  root = createRoot(host);
  api.fetchDashboard.mockResolvedValue({ summary: { count: 2 } });
  api.fetchCacheStats.mockResolvedValue({ hitRate: 2 });
  api.fetchRequestsResult.mockResolvedValue(feed('new'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function render(project: string | null = null, sync = 0, parts: { stats?: boolean; feed?: boolean } = {}) {
  await act(async () => { root.render(<Probe project={project} sync={sync} {...parts} />); });
}

it('요약과 캐시가 늦어도 피드 행을 먼저 표시하고 요약도 캐시를 기다리지 않는다', async () => {
  const dashboard = pending();
  const cache = pending();
  api.fetchDashboard.mockReturnValueOnce(dashboard.promise);
  api.fetchCacheStats.mockReturnValueOnce(cache.promise);
  await render();
  expect(host.querySelector('td')?.textContent).toBe('new');
  await act(async () => dashboard.resolve({ summary: { count: 1 } }));
  expect(host.querySelector('output')?.textContent).toBe('[{"count":1},null]');
  await act(async () => cache.resolve({ hitRate: 1 }));
  expect(host.querySelector('output')?.textContent).toBe('[{"count":1},{"hitRate":1}]');
});

it('프로젝트를 바꾼 뒤 취소를 무시하고 도착한 이전 응답을 모두 버린다', async () => {
  const dashboard = pending();
  const requests = pending();
  const cache = pending();
  api.fetchDashboard.mockReturnValueOnce(dashboard.promise);
  api.fetchRequestsResult.mockReturnValueOnce(requests.promise);
  api.fetchCacheStats.mockReturnValueOnce(cache.promise);
  await render('first');
  await render('second');
  await act(async () => {
    requests.resolve(feed('old'));
    dashboard.resolve({ summary: { count: 1 } });
    cache.resolve({ hitRate: 1 });
  });
  expect(host.querySelector('td')?.textContent).toBe('new');
  expect(host.querySelector('output')?.textContent).toBe('[{"count":2},{"hitRate":2}]');
});

it('재조회 실패 시 직전 행을 유지하고 정상 0건 응답에서 실패 표시와 행을 지운다', async () => {
  await render();
  api.fetchRequestsResult.mockResolvedValueOnce({ rows: [], failed: true });
  await render(null, 1);
  expect(host.querySelector('table')?.dataset.failed).toBe('true');
  expect(host.querySelector('td')?.textContent).toBe('new');
  api.fetchRequestsResult.mockResolvedValueOnce({ rows: [], failed: false });
  await render(null, 2);
  expect(host.querySelector('table')?.dataset.failed).toBe('false');
  expect(host.querySelector('td')).toBeNull();
});

it('세션 화면(stats:false)은 홈 숫자 묶음을 부르지 않고 표 시드만 읽는다', async () => {
  await render(null, 0, { stats: false });
  expect(api.fetchRequestsResult).toHaveBeenCalledTimes(1);
  expect(api.fetchDashboard).not.toHaveBeenCalled();
  expect(api.fetchCacheStats).not.toHaveBeenCalled();
  expect(host.querySelector('td')?.textContent).toBe('new');
});

it('홈(feed:false)은 표 시드를 부르지 않고 숫자 묶음만 읽는다', async () => {
  await render(null, 0, { feed: false });
  expect(api.fetchRequestsResult).not.toHaveBeenCalled();
  expect(api.fetchDashboard).toHaveBeenCalledTimes(1);
  expect(api.fetchCacheStats).toHaveBeenCalledTimes(1);
  expect(host.querySelector('output')?.textContent).toBe('[{"count":2},{"hitRate":2}]');
});
