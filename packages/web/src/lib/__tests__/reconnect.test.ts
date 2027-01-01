/** reconnect.test.ts — 서버가 꺼져 있을 때 화면을 다시 부르면 빈 창이 된다 */
import { afterEach, expect, it, vi } from 'vitest';
import { reconnect } from '../reconnect';

afterEach(() => vi.unstubAllGlobals());

it('서버가 답하지 않으면 화면을 다시 부르지 않는다', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
  const reload = vi.fn();
  await reconnect(reload);
  expect(reload).not.toHaveBeenCalled();
});

it('서버가 답하면 한 번 다시 부른다. 오류로 답해도 서버는 돌고 있다', async () => {
  for (const status of [200, 503]) {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status }))));
    const reload = vi.fn();
    await reconnect(reload);
    expect(reload).toHaveBeenCalledTimes(1);
  }
});
