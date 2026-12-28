/**
 * lib/use-focus-trap.ts — 모달 창 안에서만 Tab 이 돌게 한다 (5.0.1 U2, 디자이너 4 msg_c18299602558)
 *
 * role=dialog·aria-modal 만으로는 브라우저가 Tab 을 막지 않는다. 업데이트 창이 열린 채 Tab 을 6번 누르면
 * 초점이 창 밖(상단 줄·레일)으로 나갔다. 창 안 마지막 칸에서 Tab 은 첫 칸으로, 첫 칸에서 Shift+Tab 은 마지막으로 돌린다.
 * 초점이 창 밖에 있을 때 Tab 을 누르면 창 첫 칸으로 데려온다.
 */
import { type RefObject } from 'react';
import { useScreenEffect } from './screen-visible';

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

function focusables(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[hidden]') && !el.closest('details:not([open]) > :not(summary)'));
}

export function useFocusTrap(boxRef: RefObject<HTMLElement>, active = true): void {
  useScreenEffect(() => {
    if (!active) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      const box = boxRef.current;
      if (e.key !== 'Tab' || !box) return;
      const items = focusables(box);
      if (items.length === 0) { e.preventDefault(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const cur = document.activeElement;
      const inside = !!cur && box.contains(cur);
      if (!inside) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
      if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
    };
    // 캡처 — 뒤 화면 키 처리보다 먼저 받는다.
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [boxRef, active]);
}
