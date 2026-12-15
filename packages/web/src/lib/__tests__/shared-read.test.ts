import { afterEach, expect, it, vi } from 'vitest';
import { fetchStatus } from '../status-api';
import { readDocsHealth } from '../docs-health-api';
import { sharedRead } from '../shared-read';

afterEach(() => vi.unstubAllGlobals());

it('일반 상태 조회만 합치고 강제 갱신과 완료 후 재조회는 별도로 보낸다', async () => {
  const fetcher = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetcher);
  await Promise.all([fetchStatus(), fetchStatus(), fetchStatus(undefined, true)]);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher).toHaveBeenCalledWith('/api/status?fresh=1', expect.anything());
  await fetchStatus();
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('문서 건강은 프로젝트와 기간이 같은 요청만 공유한다', async () => {
  const fetcher = vi.fn(async () => Response.json({ success: true, status: 'computing' }));
  vi.stubGlobal('fetch', fetcher);
  const results = await Promise.all([{}, {}, { from: 1 }, { project: 'a' }].map(q => readDocsHealth(q)));
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(results.every(r => r?.kind === 'computing')).toBe(true);
});

it('구독자 한 명이 취소해도 다른 구독자에게 응답을 전달한다', async () => {
  const ctrl = new AbortController();
  const load = vi.fn(async (_url: string, signal: AbortSignal) => signal);
  const read = sharedRead(load);
  const first = read('same', ctrl.signal);
  const other = read('same');
  ctrl.abort();
  expect(await first).toBeNull();
  expect((await other)?.aborted).toBe(false);
  expect(load).toHaveBeenCalledTimes(1);
});

it('마지막 구독자가 취소하면 즉시 새로 요청하고 예전 응답이 새 요청을 지우지 않는다', async () => {
  const ctrl = new AbortController();
  const finish: Array<(v: number) => void> = [];
  const load = vi.fn((_url: string, _signal: AbortSignal) => new Promise<number>(r => finish.push(r)));
  const read = sharedRead(load);
  const old = read('a', ctrl.signal);
  ctrl.abort();
  expect(load.mock.calls[0][1].aborted).toBe(true);
  expect(await old).toBeNull();
  const next = read('a');
  finish[0](1);
  await Promise.resolve();
  const last = read('a');
  expect(load).toHaveBeenCalledTimes(2);
  finish[1](2);
  expect(await Promise.all([next, last])).toEqual([2, 2]);
});
