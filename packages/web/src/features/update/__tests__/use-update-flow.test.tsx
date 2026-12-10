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

vi.mock('../update-api', () => ({
  startUpdate: vi.fn(),
  fetchPrompt: vi.fn(),
  savePrompt: vi.fn(async () => {}),
  fetchNotes: vi.fn(async () => null),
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

  function Probe(): null {
    flow = useUpdateFlow({ refresh, lang: 'ko', reload });
    return null;
  }
  async function mount(): Promise<void> {
    await act(async () => { root.render(<Probe />); });
    await act(async () => {}); // fetchPrompt 결과 반영
  }

  beforeEach(() => {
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

  it('완료 띠: 아직 닫지 않은 done 만 보이고, 닫으면 본 버전을 서버에 남긴다', async () => {
    const done = { from: 'v4.16.1', to: 'v4.16.2', at: 1 };
    setServer({ ...available, state: 'none', version: null, done }, '4.16.2');
    await mount();
    expect(flow.done).toEqual(done);
    await act(async () => flow.onCloseDone());
    expect(api.savePrompt).toHaveBeenCalledWith({ doneSeenVersion: 'v4.16.2' });
    expect(flow.done).toBeNull();
  });

  it('완료 띠는 이미 본 버전이면 보이지 않는다', async () => {
    vi.mocked(api.fetchPrompt).mockResolvedValue({ promptedVersion: null, doneSeenVersion: 'v4.16.2' });
    setServer({ ...available, state: 'none', version: null, done: { from: 'v4.16.1', to: 'v4.16.2', at: 1 } }, '4.16.2');
    await mount();
    expect(flow.done).toBeNull();
  });
});
