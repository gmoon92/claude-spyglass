/**
 * 홈 비싼 세션 → 그 세션의 가장 큰 턴을 고른 채로 열기(4.17 AS-13, 기획자 대장 조건).
 * 가장 큰 턴 = 턴 요약(summary.total_tokens)이 가장 큰 턴. 표지(store.turnFocus)는 한 번 쓰고 지운다.
 * 턴을 아직 받는 중이면 기다리고, 턴이 없으면 표지만 지운다(빈 세션에서 표지가 다음 세션까지 남지 않게).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { useAppStore } from '../../../stores/app-store';
import { largestTurnId, useTurnFocus } from '../turn-focus';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const turn = (id: string, total?: number) => ({ turn_id: id, turn_index: 0, summary: total == null ? undefined : { total_tokens: total } });

describe('largestTurnId', () => {
  it('요약 토큰이 가장 큰 턴, 같으면 뒤(최근) 턴, 요약이 없으면 0 으로 본다', () => {
    expect(largestTurnId([turn('a', 10), turn('b', 300), turn('c', 20)])).toBe('b');
    expect(largestTurnId([turn('a', 50), turn('b', 50)])).toBe('b');
    expect(largestTurnId([turn('a'), turn('b', 1)])).toBe('b');
    expect(largestTurnId([])).toBeNull();
  });
});

describe('useTurnFocus', () => {
  let container: HTMLDivElement;
  let root: Root;
  const pick = vi.fn();
  function Probe({ turns, loading }: { turns: ReturnType<typeof turn>[]; loading: boolean }): null {
    useTurnFocus(turns, loading, pick);
    return null;
  }
  beforeEach(() => {
    pick.mockReset();
    container = document.createElement('div');
    root = createRoot(container);
  });
  afterEach(() => act(() => root.unmount()));

  it('표지가 있으면 받기가 끝난 뒤 가장 큰 턴을 고르고 표지를 지운다 — 받기 전 첫 렌더(loading=false, 턴 0)에는 지우지 않는다', () => {
    useAppStore.setState({ turnFocus: 'largest' });
    act(() => root.render(<Probe turns={[]} loading={false} />)); // useSessionDetail 첫 렌더 — 아직 받기 전
    expect(useAppStore.getState().turnFocus).toBe('largest');
    act(() => root.render(<Probe turns={[]} loading />));
    expect(pick).not.toHaveBeenCalled();
    expect(useAppStore.getState().turnFocus).toBe('largest');
    act(() => root.render(<Probe turns={[turn('a', 1), turn('b', 9)]} loading={false} />));
    expect(pick).toHaveBeenCalledWith('b');
    expect(useAppStore.getState().turnFocus).toBeNull();
  });

  it('표지가 없으면 아무것도 하지 않는다(평소 열기)', () => {
    useAppStore.setState({ turnFocus: null });
    act(() => root.render(<Probe turns={[turn('a', 9)]} loading={false} />));
    expect(pick).not.toHaveBeenCalled();
  });

  it('턴이 없는 세션이면 받기가 끝난 뒤 표지만 지운다', () => {
    useAppStore.setState({ turnFocus: 'largest' });
    act(() => root.render(<Probe turns={[]} loading />));
    act(() => root.render(<Probe turns={[]} loading={false} />));
    expect(pick).not.toHaveBeenCalled();
    expect(useAppStore.getState().turnFocus).toBeNull();
  });

  // 문서 건강 근거 턴(5.0.0 필수, 대응표 D4·DH-8): 주소 ?turn=<turnId> 의 턴을 고른다.
  it('특정 턴 표지: 받기가 끝난 뒤 그 턴을 고르고 표지를 지운다', () => {
    useAppStore.setState({ turnFocus: { turnId: 'a' } });
    act(() => root.render(<Probe turns={[]} loading={false} />));
    act(() => root.render(<Probe turns={[]} loading />));
    act(() => root.render(<Probe turns={[turn('a', 1), turn('b', 9)]} loading={false} />));
    expect(pick).toHaveBeenCalledWith('a');
    expect(useAppStore.getState().turnFocus).toBeNull();
  });

  it('특정 턴 표지: 이 세션에 없는 턴이면 조용히 무시하고 표지만 지운다', () => {
    useAppStore.setState({ turnFocus: { turnId: 'gone' } });
    act(() => root.render(<Probe turns={[]} loading />));
    act(() => root.render(<Probe turns={[turn('a', 1)]} loading={false} />));
    expect(pick).not.toHaveBeenCalled();
    expect(useAppStore.getState().turnFocus).toBeNull();
  });

  it('특정 턴 표지: 턴을 이미 받아 둔 상세(같은 세션 다시 열기)면 바로 고른다', () => {
    useAppStore.setState({ turnFocus: null });
    act(() => root.render(<Probe turns={[turn('a', 1), turn('b', 9)]} loading={false} />));
    act(() => { useAppStore.setState({ turnFocus: { turnId: 'a' } }); });
    expect(pick).toHaveBeenCalledWith('a');
    expect(useAppStore.getState().turnFocus).toBeNull();
  });
});
