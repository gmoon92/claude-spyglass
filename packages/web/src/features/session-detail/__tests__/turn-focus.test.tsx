/**
 * 홈 비싼 세션 → 그 세션의 가장 큰 턴을 고른 채로 열기(4.17 AS-13, 기획자 대장 조건).
 * 가장 큰 턴 = 턴 요약(summary.total_tokens)이 가장 큰 턴. 표지(store.turnFocus)는 한 번 쓰고 지운다.
 * 턴을 아직 받는 중이면 기다리고, 턴이 없으면 표지만 지운다(빈 세션에서 표지가 다음 세션까지 남지 않게).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { ScreenContext } from '../../../lib/screen-visible';
import { useAppStore, type TurnFocus } from '../../../stores/app-store';
import { largestTurnId, useTurnFocus, type TurnsArrival } from '../turn-focus';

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
  function Probe({ turns, arrival }: { turns: ReturnType<typeof turn>[]; arrival: TurnsArrival }): null {
    useTurnFocus('s1', turns, arrival, pick);
    return null;
  }
  const show = (turns: ReturnType<typeof turn>[], arrival: TurnsArrival, visible = true): void => { act(() => root.render(
    <ScreenContext.Provider value={{ visible, visit: 1 }}><Probe turns={turns} arrival={arrival} /></ScreenContext.Provider>,
  )); };
  const focus = (turnFocus: TurnFocus): void => { act(() => useAppStore.setState({ turnFocus })); };
  const left = (): TurnFocus => useAppStore.getState().turnFocus;
  beforeEach(() => {
    pick.mockReset();
    container = document.createElement('div');
    root = createRoot(container);
  });
  afterEach(() => act(() => root.unmount()));

  it('가장 큰 턴: 다 받을 때까지 기다렸다가 고르고 표지를 지운다', () => {
    focus({ sessionId: 's1', largest: true });
    show([], 'partial');
    show([turn('a', 1)], 'partial');
    expect(pick).not.toHaveBeenCalled();
    expect(left()).not.toBeNull();
    show([turn('a', 1), turn('b', 9)], 'fresh');
    expect(pick).toHaveBeenCalledWith('b');
    expect(left()).toBeNull();
  });

  it('표지가 없으면 아무것도 하지 않는다(평소 열기)', () => {
    focus(null);
    show([turn('a', 9)], 'fresh');
    expect(pick).not.toHaveBeenCalled();
  });

  it('턴이 없는 세션이면 받기가 끝난 뒤 표지만 지운다', () => {
    focus({ sessionId: 's1', largest: true });
    show([], 'fresh');
    expect(pick).not.toHaveBeenCalled();
    expect(left()).toBeNull();
  });

  it('다른 세션의 표지는 쓰지 않는다. 보이는 화면이면 지우고, 숨은 화면이면 그 세션이 열릴 때까지 둔다', () => {
    focus({ sessionId: 's2', largest: true });
    show([turn('a', 1)], 'fresh', false);
    expect(left()).toEqual({ sessionId: 's2', largest: true });
    show([turn('a', 1)], 'fresh');
    expect(left()).toBeNull();
    expect(pick).not.toHaveBeenCalled();
  });

  // 문서 건강 근거 턴(5.0.0 필수, 대응표 D4·DH-8): 주소 ?turn=<turnId> 의 턴을 고른다.
  it('특정 턴: 목록에 있으면 바로 고른다 — 다 받기 전이어도, 이미 받아 둔 상세여도', () => {
    for (const arrival of ['partial', 'old', 'fresh'] as const) {
      focus(null);
      show([turn('a', 1), turn('b', 9)], arrival);
      focus({ sessionId: 's1', turnId: 'a' });
      expect(pick.mock.calls).toEqual([['a']]);
      expect(left()).toBeNull();
      pick.mockReset();
    }
  });

  it('특정 턴: 지난번에 받은 턴에 없으면 새 답까지 기다리고, 거기에도 없으면 조용히 무시한다', () => {
    focus({ sessionId: 's1', turnId: 'gone' });
    show([turn('a', 1)], 'old');
    expect(left()).not.toBeNull();
    show([turn('a', 1)], 'fresh');
    expect(pick).not.toHaveBeenCalled();
    expect(left()).toBeNull();
  });
});
