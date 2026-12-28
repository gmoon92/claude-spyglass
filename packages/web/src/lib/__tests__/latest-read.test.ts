/**
 * latest-read.test.ts — 떠나도 끊지 않는 읽기가 답하지 않는 서버에 묶이지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_LIMIT_MS, latestRead } from '../latest-read';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('latestRead 의 시간 제한', () => {
  it.each([
    ['끊는 신호를 따르는 읽기', (signal: AbortSignal) => new Promise<string | null>((resolve) => { signal.addEventListener('abort', () => resolve(null)); })],
    ['끊는 신호를 보지 않는 읽기', () => new Promise<string | null>(() => {})],
  ])('%s도 제한이 지나면 null 로 끝나고, 다음 부름은 새로 읽는다', async (name, hang) => {
    const load = vi.fn(hang);
    const done = vi.fn();
    void latestRead(name, 'k', load).then(done);
    await vi.advanceTimersByTimeAsync(READ_LIMIT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    void latestRead(name, 'k', load);
    expect(load).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledWith(null);
    expect(load.mock.calls[0]![0].aborted).toBe(true);
    const next = vi.fn(async (_signal: AbortSignal) => '답');
    await expect(latestRead(name, 'k', next)).resolves.toBe('답');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('답이 오면 제한 시계를 남기지 않는다', async () => {
    await expect(latestRead('answered', 'k', async () => 1)).resolves.toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
