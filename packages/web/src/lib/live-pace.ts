/**
 * lib/live-pace.ts — 새 기록이 올 때 화면을 다시 읽는 간격 (5.3.2)
 *
 * 예전에는 새 요청이 올 때마다 1~2초 모아 조회를 모두 다시 불러, 열어 둔 화면이 노트북을 바쁘게 했다.
 * 규칙:
 *  - 다시 읽는 간격 = max(2초, 직전 계산 시간 × 20), 최대 30초(서버도 같은 규칙이다). 계산이 무거우면 그만큼 드물게 읽는다.
 *  - 그 사이에 온 기록은 한 번에 모은다. 앞에 부른 답이 아직 오지 않았으면 겹쳐 부르지 않는다.
 *  - 가려진 창에서는 읽지 않고, 다시 보이면 밀린 것을 한 번 읽는다.
 *  - 화면을 열 때 이미 있던 기록은 세지 않는다(그때 막 읽는다).
 *
 * 의존성: react, lib/reread-stale(afterVisible).
 * 호출 흐름: 데이터 훅 → useLivePace(맨 앞 기록 id) → tick 을 effect 의존성에, 읽을 때 begin(signal) → 답이 오면 그 함수를 부른다.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useScreen } from './screen-visible';
import { afterVisible } from './reread-stale';

/** 이어서 오는 기록을 모으는 시간. */
const GATHER_MS = 500;
export const MIN_GAP_MS = 2_000;
const MAX_GAP_MS = 30_000;
const COST_RATIO = 20;

export interface LivePace {
  /** 다시 읽을 때마다 바뀐다. */
  tick: number;
  /** 읽기 시작을 알린다. 돌려준 함수를 답이 왔을 때 부른다(서버가 준 계산 시간, 없으면 잰 시간을 쓴다). */
  begin: (signal: AbortSignal) => (computeMs?: number) => void;
}

/**
 * @param liveKey 새 기록이 오면 바뀌는 값(맨 앞 기록 id). 빈 문자열은 기록이 아니다.
 * @param scope 읽는 대상(세션 id 등). 바뀌면 새 대상을 막 읽으므로 그때의 기록은 세지 않고 밀린 것도 버린다.
 * @param minGapMs 가장 짧은 간격.
 */
export function useLivePace(liveKey: string, scope = '', minGapMs: number = MIN_GAP_MS): LivePace {
  const [tick, setTick] = useState(0);
  const { visible } = useScreen();
  const pace = useRef({ hidden: false, seen: liveKey, scope, startedAt: 0, tookMs: 0, running: 0, stop: null as (() => void) | null });

  useEffect(() => {
    const p = pace.current;
    if (!visible) {
      p.hidden = true;
      p.stop?.();
      p.stop = null;
      return;
    }
    if (p.hidden) { // 다시 보인 화면은 어차피 처음부터 읽는다
      p.hidden = false;
      p.scope = scope;
      p.seen = liveKey;
      return;
    }
    if (scope !== p.scope) {
      p.scope = scope;
      p.seen = liveKey;
      p.stop?.();
      p.stop = null;
      return;
    }
    if (liveKey === p.seen) return;
    p.seen = liveKey;
    if (!liveKey || p.stop) return; // 이미 기다리는 중이면 그 한 번이 함께 읽는다
    const wait = (ms: number): void => { p.stop = afterVisible(ms, ready); };
    const ready = (): void => {
      const gap = Math.min(Math.max(minGapMs, p.tookMs * COST_RATIO), MAX_GAP_MS);
      const left = p.running > 0 ? GATHER_MS : p.startedAt + gap - Date.now();
      if (left > 0) {
        wait(left);
        return;
      }
      p.stop = null;
      setTick((n) => n + 1);
    };
    wait(GATHER_MS);
  }, [visible, liveKey, scope, minGapMs]);

  useEffect(() => () => {
    pace.current.stop?.();
    pace.current.stop = null;
  }, []);

  const begin = useCallback((signal: AbortSignal) => {
    const p = pace.current;
    const startedAt = Date.now();
    if (p.running === 0) { p.startedAt = startedAt; p.tookMs = 0; }
    p.running += 1;
    let open = true;
    const end = (tookMs: number): void => {
      if (!open) return;
      open = false;
      p.running -= 1;
      p.tookMs = Math.max(p.tookMs, tookMs);
    };
    signal.addEventListener('abort', () => end(0), { once: true });
    return (computeMs?: number) => end(computeMs ?? Date.now() - startedAt);
  }, []);

  return { tick, begin };
}
