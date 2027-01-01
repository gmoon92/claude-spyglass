/**
 * live-pace.test.tsx — 새 기록이 올 때 화면을 다시 읽는 간격 (5.3.2)
 *
 * 단정: 기록이 쉬지 않고 와도 간격 = max(2초, 직전 계산 시간 × 20), 최대 30초. 앞의 답이 오기 전에는 겹쳐 읽지 않는다.
 *   훑어보는 값은 더 드물게 읽는다(glanceGap).
 *   가려진 창에서는 읽지 않고 다시 보이면 한 번 읽는다. 열 때 이미 있던 기록·대상이 바뀐 것은 새 기록으로 세지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { glanceGap, useLivePace } from '../live-pace';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let reads: number[] = [];
let answer: Array<(computeMs?: number) => void> = [];
let auto: number | undefined;
let hidden = false;
let gap: (() => number) | undefined;

function Probe({ live, scope }: { live: string; scope?: string }): null {
  const { tick, begin } = useLivePace(live, scope, gap);
  useEffect(() => {
    const ctrl = new AbortController();
    reads.push(Date.now());
    const answered = begin(ctrl.signal);
    if (auto === undefined) answer.push(answered);
    else answered(auto);
    return () => ctrl.abort();
  }, [tick, begin, scope]);
  return null;
}
let n = 0;
const show = (live: string, scope?: string): void => act(() => root.render(<Probe live={live} scope={scope} />));
/** ms 동안 0.25초마다 새 기록이 온다. */
const stream = (ms: number): void => { for (let t = 0; t < ms; t += 250) { show(`r${++n}`); act(() => { vi.advanceTimersByTime(250); }); } };
const setHidden = (v: boolean): void => { hidden = v; act(() => { document.dispatchEvent(new Event('visibilitychange')); }); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  hidden = false;
  gap = undefined;
  reads = [];
  answer = [];
  auto = 10;
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const gaps = (): number[] => reads.slice(1).map((t, i) => t - reads[i]!);

describe('useLivePace', () => {
  it('가벼운 조회는 2초마다, 무거운 조회는 계산 시간의 20배마다, 아주 무거워도 30초마다 읽는다', () => {
    for (const [cost, want] of [[10, 2_000], [400, 8_000], [9_000, 30_000]] as const) {
      auto = cost;
      reads = [];
      act(() => root.unmount());
      root = createRoot(document.createElement('div'));
      show('');
      stream(want * 4);
      expect(gaps().length).toBeGreaterThanOrEqual(3);
      for (const g of gaps()) { expect(g).toBeGreaterThanOrEqual(want); expect(g).toBeLessThanOrEqual(want + 500); }
    }
  });

  it('앞에 부른 답이 오지 않았으면 겹쳐 읽지 않고, 답이 오면 밀린 것을 한 번 읽는다', () => {
    auto = undefined;
    show('');
    stream(20_000);
    expect(reads).toHaveLength(1);
    act(() => answer[0]!(10));
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(reads).toHaveLength(2);
  });

  it('서버가 계산 시간을 주지 않으면 답이 오기까지 잰 시간을 쓴다', () => {
    auto = undefined;
    show('');
    act(() => { vi.advanceTimersByTime(500); });
    act(() => answer[0]!());
    auto = 10;
    stream(9_000);
    expect(reads).toHaveLength(1);
    stream(1_500);
    expect(reads).toHaveLength(2);
  });

  it('가려진 창에서는 읽지 않고, 다시 보이면 한 번 읽는다', () => {
    show('');
    setHidden(true);
    stream(20_000);
    expect(reads).toHaveLength(1);
    setHidden(false);
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(reads).toHaveLength(2);
  });

  it('열 때 이미 있던 기록으로 다시 읽지 않고, 기록이 없으면 그대로 둔다', () => {
    show('old');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(reads).toHaveLength(1);
    show('new');
    act(() => { vi.advanceTimersByTime(500); });
    expect(reads).toHaveLength(2);
  });

  it('읽는 대상이 바뀌면 그 대상의 기록·밀린 기록으로 한 번 더 읽지 않는다', () => {
    show('a1', 'A');
    show('a2', 'A'); // 밀린 기록
    show('b1', 'B'); // 대상이 바뀜 — 새로 읽는다
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(reads).toHaveLength(2);
  });

  it('훑어보는 값은 앞에서 20초, 뒤에서 1분마다 읽는다. 조용하다가 온 기록은 바로, 창으로 돌아오면 밀린 것을 바로 읽는다', () => {
    const front = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    gap = glanceGap;
    show('');
    stream(81_000);
    for (const g of gaps()) { expect(g).toBeGreaterThanOrEqual(20_000); expect(g).toBeLessThanOrEqual(20_500); }

    // 한 번에 보내면 그사이의 읽기가 끝에서야 시작한 것으로 적힌다
    for (let t = 0; t < 60; t++) act(() => { vi.advanceTimersByTime(1_000); });
    let seen = reads.length;
    show('quiet');
    act(() => { vi.advanceTimersByTime(500); });
    expect(reads).toHaveLength(seen + 1);

    front.mockReturnValue(false);
    seen = reads.length;
    stream(40_000);
    expect(reads).toHaveLength(seen);
    front.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event('focus')); vi.advanceTimersByTime(0); });
    expect(reads).toHaveLength(seen + 1);
  });

  it('화면을 떠나면 밀린 것을 읽지 않는다', () => {
    show('');
    show('x');
    act(() => root.render(null));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(reads).toHaveLength(1);
  });
});
