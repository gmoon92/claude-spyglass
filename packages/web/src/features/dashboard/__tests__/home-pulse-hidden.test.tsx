/** 「지금 볼 것」은 1분마다 다시 읽되 가려진 창에서는 쉰다 — 보지 않는 화면이 서버를 부르지 않게(5.3.2). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { usePulseCounts } from '../HomePulse';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let hidden = false;
let active = 0;
function Probe(): null { usePulseCounts(); return null; }
const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  active = 0;
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    if (u === '/api/sessions/active') active += 1;
    return new Response(JSON.stringify({ success: true, data: [] }));
  }));
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('보일 때는 1분마다, 가려지면 쉬고, 창에 돌아오면 바로 읽는다', async () => {
  await act(async () => { root.render(<Probe />); });
  await pass(60_000);
  expect(active).toBe(2);
  hidden = true;
  await pass(600_000);
  expect(active).toBe(2);
  hidden = false;
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(active).toBe(3);
});
