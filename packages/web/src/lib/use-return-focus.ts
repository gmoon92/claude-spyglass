/**
 * lib/use-return-focus.ts — 창·확인 칸이 닫히면 초점을 연 단추로 되돌린다 (5.0.0 #4, 디자이너 4 반복 동작 대조)
 *
 * 창을 닫으면 그 안에 있던 초점이 DOM 과 함께 사라져 body 로 빠지고, 다음 Tab 이 맨 위(상단 줄 상태 단추)부터
 * 시작했다. 열릴 때(첫 렌더) 초점을 가진 요소를 기억했다가, 닫힐 때 초점이 갈 곳을 잃었으면 그 요소로 돌려준다.
 * 사용자가 그새 다른 곳을 눌러 초점이 살아 있으면 빼앗지 않는다.
 */
import { useEffect, useState } from 'react';

function lostFocus(): boolean {
  const a = document.activeElement;
  return !a || a === document.body || !a.isConnected;
}

/**
 * @param fallback 연 단추가 없을 때(열린 순간 초점이 body·없음 — 저절로 뜬 창) 닫힌 뒤 초점 받을 요소(닫히는 순간 찾는다).
 *   예: 저절로 뜬 업데이트 창 → 상단 '업데이트 있음' 배지(다시 열 곳, 5.0.1).
 */
export function useReturnFocus(fallback?: () => HTMLElement | null): void {
  const [getFallback] = useState(() => fallback);
  // 첫 렌더 시점 — 자식 effect 가 창 안 단추로 초점을 옮기기 전에 연 단추를 잡는다.
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null,
  );
  useEffect(() => () => {
    if (!opener) {
      if (getFallback && lostFocus()) getFallback()?.focus();
      return;
    }
    if (!opener.isConnected || !lostFocus()) return;
    opener.focus();
    // 연 단추가 같은 커밋에서 아직 disabled 면(적용 중 등) 다음 프레임에 한 번 더.
    if (document.activeElement !== opener) requestAnimationFrame(() => { if (opener.isConnected && lostFocus()) opener.focus(); });
  }, [opener, getFallback]);
}

/**
 * 연 단추 없이 저절로 뜬 띠(예: 첫 기록 띠)가 닫히면 정해 둔 자리로 초점을 옮긴다(5.0.1 F07 F5).
 * 닫기 단추가 DOM 과 함께 사라져 body 로 빠지는 것을 막는다. 초점이 이미 다른 곳에 살아 있으면 빼앗지 않는다.
 * @param getTarget 닫힌 뒤 초점 받을 요소(닫히는 순간 찾는다). 없으면 아무것도 하지 않는다.
 */
export function useFocusOnClose(getTarget: () => HTMLElement | null): void {
  const [target] = useState(() => getTarget);
  useEffect(() => () => {
    const move = (): void => {
      if (!lostFocus()) return;
      target()?.focus();
    };
    move();
    if (lostFocus()) requestAnimationFrame(move);
  }, [target]);
}
