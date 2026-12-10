/**
 * 레일 숫자 — 서버가 문서 건강을 Worker 로 계산하는 동안(202 computing) 숫자를 비워 두고 retry_after_ms 뒤 다시 읽는다.
 * 계약: 메타 조수 fix/docs-health-off-main(중간 대장 합의 msg_66a804c026e6).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useDocsToFix } from '../use-top-data';
import { mergedData, docsHealthEnvelope } from '../../../test-support/docs-health-fixture';
import { ensureDom } from '../../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
let calls = 0;
let latest: number | null | undefined;
function Probe(): null { latest = useDocsToFix(); return null; }

describe('useDocsToFix — 계산 중', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    calls = 0; latest = undefined;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return calls === 1
        ? new Response(JSON.stringify({ success: true, status: 'computing', retry_after_ms: 1000 }), { status: 202 })
        : new Response(JSON.stringify(docsHealthEnvelope(mergedData())), { status: 200 });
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
  async function flush(): Promise<void> {
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  }

  it('202 면 숫자 없음, retry_after_ms 뒤 다시 읽어 숫자', async () => {
    await act(async () => { root.render(<Probe />); });
    await flush();
    expect(latest).toBeNull();
    expect(calls).toBe(1);
    await act(async () => { vi.advanceTimersByTime(1000); });
    await flush();
    expect(calls).toBe(2);
    expect(typeof latest).toBe('number');
  });
});
