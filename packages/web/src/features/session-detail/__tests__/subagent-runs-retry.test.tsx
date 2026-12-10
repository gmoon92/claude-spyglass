/**
 * useSubagentRuns — 실행 목록 받기가 한 번 실패하면 잠시 뒤 한 번 더 받는다 (5.0.0 S1 검토).
 * 실패한 채로 두면 그 세션 내내 칩이 비고(숫자도 '—'도 없음) 새 턴이 와야 다시 받았다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { useSubagentRuns, SUBAGENT_RUNS_RETRY_MS } from '../use-subagent-runs';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const realFetch = globalThis.fetch;

describe('useSubagentRuns — 한 번 실패하면 한 번 더', () => {
  let container: HTMLElement;
  let root: Root;
  let runs: ReturnType<typeof useSubagentRuns> = null;
  let calls = 0;
  function Harness() { runs = useSubagentRuns('s1', 1); return null; }

  beforeEach(() => {
    vi.useFakeTimers();
    calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response('boom', { status: 503 });
      return new Response(JSON.stringify({ success: true, data: [
        { agent_id: 'a1', agent_type: 'Explore', agent_tool_use_id: 'tu1', turn_id: 'T1', tokens_total: 10, first_at: 1 },
      ] }), { status: 200 });
    }) as unknown as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    globalThis.fetch = realFetch;
    vi.useRealTimers();
  });

  it('첫 응답이 실패면 SUBAGENT_RUNS_RETRY_MS 뒤 다시 받아 실행 목록을 채운다', async () => {
    await act(async () => { root.render(createElement(Harness)); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(runs).toBeNull();
    expect(calls).toBe(1);
    await act(async () => { vi.advanceTimersByTime(SUBAGENT_RUNS_RETRY_MS); });
    for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
    expect(calls).toBe(2);
    expect(runs?.map((r) => r.agent_id)).toEqual(['a1']);
  });

  it('같은 세션을 받는 중에 턴 수(refreshKey)가 바뀌어도 요청을 다시 보내지 않는다 — 한 번 열 때 한 번', async () => {
    let release: (r: Response) => void = () => {};
    let n = 0;
    globalThis.fetch = vi.fn(() => {
      n += 1;
      return new Promise<Response>((resolve) => { release = resolve; });
    }) as unknown as typeof fetch;
    let key = 0;
    function Keyed() { runs = useSubagentRuns('s1', key); return null; }
    await act(async () => { root.render(createElement(Keyed)); });
    key = 5; // 첫 요청이 끝나기 전에 턴이 들어온다(0 → N)
    await act(async () => { root.render(createElement(Keyed)); });
    expect(n).toBe(1);
    await act(async () => {
      release(new Response(JSON.stringify({ success: true, data: [
        { agent_id: 'a1', agent_type: 'Explore', agent_tool_use_id: 'tu1', turn_id: 'T1', tokens_total: 10, first_at: 1 },
      ] }), { status: 200 }));
    });
    for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
    expect(n).toBe(1);
    expect(runs?.map((r) => r.agent_id)).toEqual(['a1']);
  });
});
