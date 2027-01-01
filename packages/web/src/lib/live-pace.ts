/**
 * lib/live-pace.ts — 새 기록이 올 때 화면을 다시 읽는 간격 (5.3.2)
 *
 * 예전에는 새 요청이 올 때마다 1~2초 모아 조회를 모두 다시 불러, 열어 둔 화면이 노트북을 바쁘게 했다.
 * 규칙:
 *  - 다시 읽는 간격 = max(2초, 직전 계산 시간 × 20), 최대 30초(서버도 같은 규칙이다). 계산이 무거우면 그만큼 드물게 읽는다.
 *  - 훑어보는 값(하루 그림, 쓴 양, 한도, 패널)은 glanceGap 으로 더 드물게 읽는다: 앞에 있으면 20초, 다른 앱을 쓰는 중이면 1분.
 *    켜 둔 창이 쓰는 CPU 의 반은 새 값으로 그림을 다시 그리는 데 든다. 조용하다가 온 첫 기록은 바로 읽는다.
 *  - 그 사이에 온 기록은 한 번에 모은다. 앞에 부른 답이 아직 오지 않았으면 겹쳐 부르지 않는다.
 *  - 가려진 창에서는 읽지 않고, 다시 보이면 밀린 것을 한 번 읽는다.
 *  - 화면을 열 때 이미 있던 기록은 세지 않는다(그때 막 읽는다).
 *  - 기록이 왔다는 것만으로 화면을 다시 그리지 않으려면 liveKey 를 상태로 받지 말고 come 으로 알린다(lib/use-live-read).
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
/** 훑어보는 값의 간격. 창으로 돌아오면 밀린 것을 바로 읽는다. */
export const glanceGap = (): number => (document.hasFocus() ? 20_000 : 60_000);
const COST_RATIO = 20;

export interface LivePace {
  /** 다시 읽을 때마다 바뀐다. */
  tick: number;
  /** 읽기 시작을 알린다. 돌려준 함수를 답이 왔을 때 부른다(서버가 준 계산 시간, 없으면 잰 시간을 쓴다). */
  begin: (signal: AbortSignal) => (computeMs?: number) => void;
  /** 새 기록이 왔다고 알린다. 다시 읽을 때가 되어야 tick 이 바뀐다. */
  come: (liveKey: string) => void;
}

/**
 * @param liveKey 새 기록이 오면 바뀌는 값(맨 앞 기록 id). 빈 문자열은 기록이 아니다.
 * @param scope 읽는 대상(세션 id 등). 바뀌면 새 대상을 막 읽으므로 그때의 기록은 세지 않고 밀린 것도 버린다.
 * @param minGap 가장 짧은 간격. 함수면 읽을 때마다 묻는다.
 */
export function useLivePace(liveKey: string, scope = '', minGap: number | (() => number) = MIN_GAP_MS): LivePace {
  const [tick, setTick] = useState(0);
  const { visible } = useScreen();
  const gapOf = useRef(minGap);
  gapOf.current = minGap;
  const pace = useRef({ hidden: false, seen: liveKey, scope, startedAt: 0, tookMs: 0, running: 0, stop: null as (() => void) | null });

  const come = useCallback((key: string): void => {
    const p = pace.current;
    if (key === p.seen) return;
    p.seen = key;
    if (!key || p.stop) return; // 이미 기다리는 중이면 그 한 번이 함께 읽는다
    const wait = (ms: number): void => {
      const stop = afterVisible(ms, ready);
      window.addEventListener('focus', again);
      p.stop = () => { stop(); window.removeEventListener('focus', again); };
    };
    const again = (): void => { p.stop?.(); wait(0); };
    const ready = (): void => {
      p.stop?.();
      const min = typeof gapOf.current === 'number' ? gapOf.current : gapOf.current();
      const gap = Math.max(min, Math.min(p.tookMs * COST_RATIO, MAX_GAP_MS));
      const left = p.running > 0 ? GATHER_MS : p.startedAt + gap - Date.now();
      if (left > 0) {
        wait(left);
        return;
      }
      p.stop = null;
      setTick((n) => n + 1);
    };
    wait(GATHER_MS);
  }, []);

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
    come(liveKey);
  }, [visible, liveKey, scope, come]);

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

  return { tick, begin, come };
}
