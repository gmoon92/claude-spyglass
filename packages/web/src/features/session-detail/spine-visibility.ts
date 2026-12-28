/**
 * features/session-detail/spine-visibility.ts — 턴 줄기에서 고른 턴이 보이게 한다.
 *
 * 왜: .turn-spine 은 높이 상한 안에서 스스로 스크롤한다(assets/css/turn-view.css — 200+ 턴이 여러 줄로 감길 때).
 *   턴이 수십 개인 세션에서 오래된 턴을 고르면(문서 건강 근거 턴 ?turn=, 홈 비싼 세션 '가장 큰 턴') 그 턴 줄이
 *   줄기의 보이지 않는 아래쪽에 있어 "열었는데 강조가 안 보인다". 고른 턴이 바뀌면 줄기 상자만 스크롤한다.
 *   scrollIntoView 는 페이지 전체까지 움직이므로 쓰지 않는다. 이미 보이면 그대로 둔다(마커를 눌러 고른 경우).
 *
 * 호출 흐름: FlowPane(.turn-spine ref) → useKeepActiveTurnVisible(ref, activeTurnId)
 */
import type { RefObject } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';

/** box 안에서 el 이 보이도록 box.scrollTop 만 고친다(margin 만큼 여유). */
export function keepInView(box: HTMLElement, el: HTMLElement, margin = 8): void {
  const b = box.getBoundingClientRect();
  const e = el.getBoundingClientRect();
  if (e.bottom > b.bottom) box.scrollTop += e.bottom - b.bottom + margin;
  else if (e.top < b.top) box.scrollTop -= b.top - e.top + margin;
}

export function useKeepActiveTurnVisible(boxRef: RefObject<HTMLElement | null>, activeTurnId: string | null): void {
  // 그리기 전에 맞춘다 — 탭을 다시 열 때는 뒤이어 읽던 자리로 되돌린다(use-tab-scroll).
  useBeforePaint(() => {
    const box = boxRef.current;
    if (!box || !activeTurnId) return;
    const el = [...box.querySelectorAll<HTMLElement>('[data-turn]')].find((n) => n.dataset.turn === activeTurnId);
    if (el) keepInView(box, el);
  }, [boxRef, activeTurnId]);
}
