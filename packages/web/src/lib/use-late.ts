/**
 * lib/use-late.ts — 기다림이 길어질 때만 켜지는 표시
 *
 * 답이 곧 오면 표시가 번쩍였다 사라져 더 어수선하다. 같은 것을 정한 시간 넘게 기다릴 때만 true 다.
 * 기다리는 것(열쇠)이 바뀌면 처음부터 다시 잰다.
 *
 * 의존성: react. 호출 흐름: HomeLayout → useLate(기다리는 기간 또는 null) → 기간 단추의 점·카드의 aria-busy.
 */
import { useEffect, useState } from 'react';

export const LATE_AFTER_MS = 300;

export function useLate(waitingFor: string | null): boolean {
  const [late, setLate] = useState<string | null>(null);
  useEffect(() => {
    if (waitingFor === null) return undefined;
    const id = setTimeout(() => setLate(waitingFor), LATE_AFTER_MS);
    return () => { clearTimeout(id); setLate(null); };
  }, [waitingFor]);
  return waitingFor !== null && late === waitingFor;
}
