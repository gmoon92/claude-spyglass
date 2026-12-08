/**
 * status-api.test.tsx — 상태 조회 훅이 다시 읽는 시점 (C1·C2)
 *
 * "전체 진단 다시 실행" 버튼을 없앤 대신 화면 진입·창 포커스·60초마다 저절로 다시 읽어야 한다.
 * 다시 읽다 실패해도 이전 값은 그대로 두고 오류만 알린다(줄이 사라지지 않게).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { STATUS_REFRESH_MS, useStatus, type StatusData, type StatusState } from '../status-api';
import { STATUS_EXAMPLE } from './status-fixture';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useStatus', () => {
  let root: Root;
  let api: StatusState;
  let calls: number;
  let next: () => Promise<StatusData>;

  const fetcher = () => {
    calls += 1;
    return next();
  };
  function Harness() {
    api = useStatus(fetcher);
    return null;
  }
  const flush = () => act(async () => { await Promise.resolve(); });

  beforeEach(async () => {
    vi.useFakeTimers();
    calls = 0;
    next = () => Promise.resolve(STATUS_EXAMPLE);
    const el = document.createElement('div');
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => root.render(createElement(Harness)));
    await flush();
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('화면에 들어오면 한 번 읽는다', () => {
    expect(calls).toBe(1);
    expect(api.data?.overall).toBe('warn');
  });

  it('창에 포커스가 오면 다시 읽는다', async () => {
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await flush();
    expect(calls).toBe(2);
  });

  it('60초마다 다시 읽는다', async () => {
    await act(async () => { vi.advanceTimersByTime(STATUS_REFRESH_MS); });
    await flush();
    expect(calls).toBe(2);
  });

  it('다시 읽다 실패해도 이전 값은 남기고 오류를 알린다', async () => {
    next = () => Promise.reject(new Error('status 404'));
    await act(async () => { api.refetch(); });
    await flush();
    expect(api.data?.overall).toBe('warn');
    expect(api.error).toBe('status 404');
  });
});
