/**
 * useUpdateFlow — 업데이트 흐름 결선(update-flow-plan 4·5절, 결정 1·9).
 * 서버 API(update-api)만 가짜로 두고 version-store·타이머는 실제로 돈다(createRoot + act, keyboard-shortcuts 선례).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UpdateInfo } from '@spyglass/types';
import { ensureDom } from '../../../test-support/ensure-dom';
import { useVersionStore } from '../../../stores/version-store';
import type { VersionPayload } from '../../dashboard/version-check-controller';
import { RECONNECT_POLL_MS, useUpdateFlow, type UpdateFlow } from '../use-update-flow';
import * as api from '../update-api';
import { statusEnvelope } from '../../../test-support/status-fixture';

// 이번 실행이 시작하기 상태(받은 기록 0건)로 시작했는지 — 기본은 기록 있음.
let statusHasRecords = true;
function statusPayload(): unknown {
  const env = statusEnvelope();
  for (const i of env.data.items as Array<{ id: string; detail: Record<string, unknown> }>) {
    if (i.id === 'hooks') i.detail.lastEventAt = statusHasRecords ? 1 : null;
    if (i.id === 'proxy') i.detail.lastRequestAt = statusHasRecords ? 1 : null;
  }
  return env.data;
}
vi.mock('../../../lib/status-api', async (orig) => ({
  ...(await orig<typeof import('../../../lib/status-api')>()),
  fetchStatus: vi.fn(async () => statusPayload()),
}));

vi.mock('../update-api', () => ({
  startUpdate: vi.fn(),
  fetchPrompt: vi.fn(),
  savePrompt: vi.fn(async () => {}),
  isSlowFirstOpen: vi.fn(async () => false),
}));

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const available: UpdateInfo = {
  state: 'available', version: 'v4.16.2', current: 'v4.16.1', action: 'install-restart', command: null, downloadUrl: null,
  pending: null, blocked: null, activeSessions: 0, phase: null, failure: null, done: null, releaseUrl: null,
};

function setServer(update: UpdateInfo, running = '4.16.1'): void {
  useVersionStore.setState((s) => ({
    view: { ...s.view, badge: 'update', update, runningVersion: running, currentVersion: running },
  }));
}

describe('useUpdateFlow', () => {
  let container: HTMLDivElement;
  let root: Root;
  let flow: UpdateFlow;
  const refresh = vi.fn<() => Promise<VersionPayload | null>>();
  const reload = vi.fn();

  let hold = false;
  function Probe(): null {
    flow = useUpdateFlow({ refresh, reload, hold });
    return null;
  }
  async function mount(): Promise<void> {
    await act(async () => { root.render(<Probe />); });
    await act(async () => {}); // fetchPrompt·fetchStatus 결과 반영
    await act(async () => {});
  }

  beforeEach(() => {
    statusHasRecords = true;
    hold = false;
    vi.mocked(api.fetchPrompt).mockResolvedValue({ promptedVersion: null, doneSeenVersion: null });
    vi.mocked(api.savePrompt).mockClear();
    vi.mocked(api.startUpdate).mockReset();
    refresh.mockReset().mockResolvedValue(null);
    reload.mockReset();
    useVersionStore.setState({ view: { badge: 'loading' }, modalOpen: false, dialogAuto: false });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it('처음 발견한 버전이면 한 번 자동으로 열고 서버에 물어본 버전을 남긴다', async () => {
    setServer(available);
    await mount();
    expect(flow.open).toBe(true);
    expect(flow.auto).toBe(true);
    expect(api.savePrompt).toHaveBeenCalledWith({ promptedVersion: 'v4.16.2' });
  });

  it('시작하기 상태(받은 기록 0건)로 시작한 실행에서는 자동 창을 띄우지 않고 배지만 둔다 — 물어본 버전도 남기지 않는다', async () => {
    statusHasRecords = false;
    setServer(available);
    await mount();
    expect(flow.open).toBe(false);
    expect(flow.info.state).toBe('available');
    expect(useVersionStore.getState().view.badge).toBe('update');
    expect(api.savePrompt).not.toHaveBeenCalled();
  });

  it('시작하기가 같은 실행 안에서 끝나도(첫 기록) 창을 띄우지 않고, 다음 실행부터 한 번 연다', async () => {
    statusHasRecords = false;
    setServer(available);
    await mount();
    statusHasRecords = true; // 첫 기록이 들어옴
    await act(async () => { setServer({ ...available, activeSessions: 1 }); });
    await act(async () => {});
    expect(flow.open).toBe(false);
    // 다음 실행 — 새로 띄우면 기록이 있으므로 처음 발견한 버전 한 번 자동으로
    act(() => root.unmount());
    root = createRoot(container);
    await mount();
    expect(flow.open).toBe(true);
    expect(api.savePrompt).toHaveBeenCalledWith({ promptedVersion: 'v4.16.2' });
  });

  it('묻지 말아야 할 때는 열지도 적지도 않고, 그때가 지나면 한 번 묻는다', async () => {
    hold = true;
    setServer(available);
    await mount();
    expect(flow.open).toBe(false);
    expect(api.savePrompt).not.toHaveBeenCalled();
    hold = false;
    await mount();
    expect(flow.open).toBe(true);
    expect(api.savePrompt).toHaveBeenCalledOnce();
  });

  it('[나중에] 로 닫은 뒤에는 다시 자동으로 열지 않는다(배지만 남는다)', async () => {
    setServer(available);
    await mount();
    await act(async () => flow.onLater());
    setServer({ ...available, activeSessions: 1 }); // 폴링으로 값이 다시 와도
    await act(async () => {});
    expect(flow.open).toBe(false);
    expect(useVersionStore.getState().update.state).toBe('available');
  });

  it('이미 물어본 버전이거나 기록을 아직 못 읽었으면 자동으로 열지 않는다', async () => {
    vi.mocked(api.fetchPrompt).mockResolvedValue({ promptedVersion: 'v4.16.2', doneSeenVersion: null });
    setServer(available);
    await mount();
    expect(flow.open).toBe(false);

    act(() => root.unmount());
    root = createRoot(container);
    vi.mocked(api.fetchPrompt).mockResolvedValue(null); // 서버에 API 없음·실패
    await mount();
    expect(flow.open).toBe(false);
  });

  it('[지금 업데이트] → 곧바로 진행 화면, 2초 간격으로 다시 받아 실행 중 버전이 바뀌면 새로고침', async () => {
    vi.useFakeTimers();
    vi.mocked(api.startUpdate).mockResolvedValue({ kind: 'follow', accepted: true });
    setServer(available);
    await mount();
    await act(async () => flow.onPrimary());
    expect(api.startUpdate).toHaveBeenCalledTimes(1);
    expect(flow.info.state).toBe('installing');
    expect(flow.info.phase).toBe('download');

    refresh.mockResolvedValue(null); // 서버가 내려갔다 → 다시 시작하는 중 띠
    await act(async () => { await vi.advanceTimersByTimeAsync(RECONNECT_POLL_MS); });
    expect(flow.restarting).toBe(true);
    expect(reload).not.toHaveBeenCalled();

    refresh.mockResolvedValue({ currentVersion: '4.16.2', runningVersion: '4.16.2' });
    await act(async () => { await vi.advanceTimersByTimeAsync(RECONNECT_POLL_MS); });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('업데이트 중에는 [지금 업데이트] 를 다시 눌러도 요청을 또 보내지 않는다', async () => {
    vi.mocked(api.startUpdate).mockReturnValue(new Promise(() => {}));
    setServer(available);
    await mount();
    await act(async () => flow.onPrimary());
    await act(async () => flow.onPrimary());
    expect(api.startUpdate).toHaveBeenCalledTimes(1);
  });

  it('요청이 실패하면 실패 화면(이유) — 닫으면 다시 "업데이트 있음"', async () => {
    vi.mocked(api.startUpdate).mockResolvedValue({ kind: 'failed', reason: 'local-changes' });
    setServer(available);
    await mount();
    await act(async () => flow.onPrimary());
    expect(flow.info.state).toBe('failed');
    expect(flow.info.failure?.reason).toBe('local-changes');
    await act(async () => flow.onLater());
    expect(flow.info.state).toBe('available');
  });

  it('서버가 거절하며 상태를 주면(409 등) 진행 표시를 내리고 서버 값을 따른다', async () => {
    vi.mocked(api.startUpdate).mockResolvedValue({ kind: 'follow', accepted: false });
    setServer(available);
    await mount();
    await act(async () => flow.onPrimary());
    expect(flow.info.state).toBe('available');
    expect(refresh).toHaveBeenCalled();
  });

  it('서버가 실패를 말하면(restart-timeout 등) 그대로 보인다 — 화면 자체 타이머 없음', async () => {
    setServer({ ...available, state: 'failed', failure: { reason: 'restart-timeout', log: [] } });
    await mount();
    expect(flow.info.failure?.reason).toBe('restart-timeout');
    expect(flow.restarting).toBe(false);
  });

  it('끝난 뒤의 안내: 아직 닫지 않은 done 만 보이고, 닫으면 본 버전을 서버에 남긴다', async () => {
    const done = { from: 'v4.16.1', to: 'v4.16.2', at: 1 };
    setServer({ ...available, state: 'none', version: null, done }, '4.16.2');
    await mount();
    expect(flow.done).toEqual(done);
    await act(async () => flow.onCloseDone());
    expect(api.savePrompt).toHaveBeenCalledWith({ doneSeenVersion: 'v4.16.2' });
    expect(flow.done).toBeNull();
  });

  it('끝난 뒤의 안내는 이미 본 버전이면 보이지 않는다', async () => {
    vi.mocked(api.fetchPrompt).mockResolvedValue({ promptedVersion: null, doneSeenVersion: 'v4.16.2' });
    setServer({ ...available, state: 'none', version: null, done: { from: 'v4.16.1', to: 'v4.16.2', at: 1 } }, '4.16.2');
    await mount();
    expect(flow.done).toBeNull();
  });

  it('끝난 뒤의 안내는 저절로 닫히지 않는다', async () => {
    setServer({ ...available, state: 'none', version: null, done: { from: 'v4.16.1', to: 'v4.16.2', at: 1 } }, '4.16.2');
    await mount();
    vi.useFakeTimers();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(flow.done).not.toBeNull();
  });

  it('처음 열 때 오래 걸리는 버전인지는 안내가 떠 있는 동안 미리 읽는다', async () => {
    vi.mocked(api.isSlowFirstOpen).mockResolvedValueOnce(true);
    setServer(available);
    await mount();
    expect(api.isSlowFirstOpen).toHaveBeenCalledWith('v4.16.2');
    expect(flow.slowFirstOpen).toBe(true);
  });

  it('메뉴에서 직접 확인한 결과는 닫을 때까지 남고, 새 버전을 열라고 하면 비켜 선다', async () => {
    let onFound: ((f: unknown) => void) | undefined;
    let onOpen: (() => void) | undefined;
    const off = (): void => {};
    (window as unknown as { electronAPI?: unknown }).electronAPI = { update: {
      getState: async () => null, apply: async () => true, onState: () => off,
      onOpenDialog: (cb: () => void) => { onOpen = cb; return off; }, onFound: (cb: (f: unknown) => void) => { onFound = cb; return off; },
    } };
    try {
      await mount();
      act(() => onFound?.({ kind: 'latest', version: '4.16.1' }));
      expect(flow.found).toEqual({ kind: 'latest', version: '4.16.1' });
      act(() => flow.onCloseFound());
      expect(flow.found).toBeNull();
      act(() => onFound?.({ kind: 'failed', version: null }));
      act(() => onOpen?.());
      expect(flow.found).toBeNull();
      expect(flow.open).toBe(true);
    } finally { delete (window as unknown as { electronAPI?: unknown }).electronAPI; }
  });
});
