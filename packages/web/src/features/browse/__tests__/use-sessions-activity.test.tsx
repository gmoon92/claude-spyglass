/**
 * @vitest-environment happy-dom
 *
 * useSessionsActivity — 보이는 세션 id 묶음으로 /api/sessions/activity 를 한 번 부르고 결과를 id → 값으로 준다(4.17 F08).
 * 다시 받기 규칙은 공용 훅(use-session-batch)이라 use-sessions-context.test 가 함께 지킨다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useSSEStore, initialSSEState } from '../../../stores/sse-store';
import { useSessionsActivity } from '../use-sessions-activity';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;
let latest: Record<string, unknown> = {};

function Probe(): null {
  latest = useSessionsActivity(['s1', 's2']);
  return null;
}

beforeEach(async () => {
  useSSEStore.setState({ ...initialSSEState });
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: { s1: { files_edited: 2, commands: 3, web: 0, duration_ms: 9 } } })));
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Probe />));
  await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('useSessionsActivity', () => {
  it('목록 id 묶음으로 한 번 받아 id → 값으로 준다', () => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/sessions/activity?ids=s1%2Cs2');
    expect(latest).toEqual({ s1: { files_edited: 2, commands: 3, web: 0, duration_ms: 9 } });
  });
});
