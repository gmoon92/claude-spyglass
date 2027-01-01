// @vitest-environment jsdom
/** 표 시드 응답 순서·실패 회귀 검사. fetcher 대역 → useFeedSeed → useFeedRows → 표 행. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useFeedSeed } from '../use-feed-seed';
import { useFeedRows } from '../use-feed-rows';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';

const api = vi.hoisted(() => ({
  fetchDashboard: vi.fn(),
  fetchRequestsResult: vi.fn(),
  fetchCacheStats: vi.fn(),
}));
vi.mock('../../../api/fetchers', () => api);

function pending() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const feed = (id: string) => ({ rows: [{ id, session_id: id, type: 'prompt' }], failed: false });

function Probe({ project, sync, enabled = true }: { project: string | null; sync: number; enabled?: boolean }) {
  const data = useFeedSeed({ activeRange: null, projectFilter: project, sseResyncs: sync, enabled });
  const feed = useSSEStore((s) => s.feed);
  const { filteredFeedRows } = useFeedRows({
    ...data, projectFilter: project, feed, sidebarSessions: [], feedFilter: 'all', searchQuery: '',
  });
  return (
    <table data-failed={data.feedLoadFailed} data-loading={data.feedLoading}><tbody>
      {filteredFeedRows.map(({ id, model }) => <tr key={String(id)} data-model={String(model)}><td>{String(id)}</td></tr>)}
    </tbody></table>
  );
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  root = createRoot(host);
  api.fetchRequestsResult.mockResolvedValue(feed('new'));
});
afterEach(() => {
  act(() => root.unmount());
  useSSEStore.setState(initialSSEState);
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function render(project: string | null = null, sync = 0, enabled = true) {
  await act(async () => { root.render(<Probe project={project} sync={sync} enabled={enabled} />); });
}

it('프로젝트를 바꾼 뒤 취소를 무시하고 도착한 이전 응답을 버린다', async () => {
  const requests = pending();
  api.fetchRequestsResult.mockReturnValueOnce(requests.promise);
  await render('first');
  await render('second');
  await act(async () => requests.resolve(feed('old')));
  expect(host.querySelector('td')?.textContent).toBe('new');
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

it('표 시드만 읽고 홈 숫자 묶음(/api/dashboard·/api/stats/cache)은 부르지 않는다', async () => {
  await render();
  expect(api.fetchRequestsResult).toHaveBeenCalledTimes(1);
  expect(api.fetchDashboard).not.toHaveBeenCalled();
  expect(api.fetchCacheStats).not.toHaveBeenCalled();
  expect(host.querySelector('td')?.textContent).toBe('new');
});

it('enabled:false(상세가 열림)면 아무것도 읽지 않는다', async () => {
  await render(null, 0, false);
  expect(api.fetchRequestsResult).not.toHaveBeenCalled();
  expect(host.querySelector('td')).toBeNull();
});

it('첫 답 전에만 불러오는 중이고, 실패하면 풀린다', async () => {
  const table = () => host.querySelector('table')!.dataset;
  const requests = pending();
  api.fetchRequestsResult.mockReturnValueOnce(requests.promise);
  await render('loading-a');
  expect(table()).toMatchObject({ loading: 'true', failed: 'false' });
  await act(async () => requests.resolve({ rows: [], failed: true }));
  expect(table()).toMatchObject({ loading: 'false', failed: 'true' });
  // 다음 조건의 첫 답 전에는 앞 조건의 실패를 보이지 않는다.
  api.fetchRequestsResult.mockReturnValueOnce(pending().promise);
  await render('loading-b');
  expect(table()).toMatchObject({ loading: 'true', failed: 'false' });
  // 다시 돌아오면 지난 행이 있으므로 불러오는 중이 아니다.
  await render('loading-c');
  await render('loading-b', 1);
  await render('loading-c', 2);
  expect(table()).toMatchObject({ loading: 'false' });
});

it('앞 프로젝트의 실패 표시가 지난 행이 있는 프로젝트로 옮겨도 남지 않는다', async () => {
  const failed = () => host.querySelector('table')!.dataset.failed;
  await render('kept');
  api.fetchRequestsResult.mockResolvedValueOnce({ rows: [], failed: true });
  await render('broken');
  expect(failed()).toBe('true');
  api.fetchRequestsResult.mockReturnValueOnce(pending().promise);
  await render('kept');
  expect(host.querySelector('td')?.textContent).toBe('new');
  expect(failed()).toBe('false');
});

it('다시 읽은 시드가 먼저 온 라이브 행의 빈 값을 채우고, 읽는 사이 온 라이브 값은 덮지 않는다', async () => {
  const push = (id: string, model: string | null) => useSSEStore.getState().applyNewRequest({ id, session_id: 's', type: 'tool_call', timestamp: 1, model } as never);
  const models = () => Object.fromEntries([...host.querySelectorAll('tr')].map((r) => [r.textContent, r.dataset.model]));
  await render('fill');
  await act(async () => { push('a', null); push('b', null); });
  const requests = pending();
  api.fetchRequestsResult.mockReturnValueOnce(requests.promise);
  await render('fill', 1);
  await act(async () => push('b', 'live'));
  const row = (id: string) => ({ id, session_id: 's', type: 'tool_call', timestamp: 1, model: 'seed' });
  await act(async () => requests.resolve({ rows: [row('a'), row('b')], failed: false }));
  expect(models()).toEqual({ a: 'seed', b: 'live' });
});
