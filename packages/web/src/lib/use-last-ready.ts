/**
 * lib/use-last-ready.ts — 새 조건의 값을 기다리는 동안 보던 것을 그대로 둔다 (5.3.4)
 *
 * 화면을 연 채로 조건(기간)을 바꾸면 새 열쇠에는 아직 값이 없어 카드가 비었다가 다시 찼다. 새 값이 오기 전까지 마지막으로
 * 받은 묶음을 돌려준다. 값만 두면 앞 기간의 값이 새 기간의 값으로 읽히므로, 호출처는 값과 그 기간 이름을 한 묶음으로 넘긴다.
 * 화면을 새로 열었을 때는 지난 묶음이 없다 — 받은 적 없는 조건이면 스켈레톤이다.
 *
 * 의존성: react. 호출 흐름: HomeLayout → useLastReady(받았나, { 값, 기간 이름, 열쇠 }) → 카드.
 */
import { useEffect, useRef } from 'react';

export function useLastReady<T>(ready: boolean, value: T): T {
  const last = useRef<{ value: T } | null>(null);
  useEffect(() => {
    if (ready) last.current = { value };
  });
  return ready ? value : (last.current?.value ?? value);
}
