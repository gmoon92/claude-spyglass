/**
 * components/notice/use-notice-focus.ts — 안내 카드 안의 초점을 잃지 않게 한다
 *
 * 글이 바뀌면 자리를 다시 재느라 카드가 메뉴와 그 옆을 오가고, 누른 뒤에는 단추가 바뀌거나 카드가 없어진다.
 * 그때마다 초점이 body 로 가면 키보드로는 처음부터 다시 짚어야 한다.
 */
import { useCallback, useRef, type FocusEvent } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';

export interface NoticeFocus { onFocus: (e: FocusEvent<HTMLElement>) => void; onBlur: () => void }

/** 카드가 없어지면 초점이 갈 곳. 앞의 것부터. */
const AFTER = ['.notice-chip', '.win-note:not(:disabled)', '.win-side [aria-current=page]'];
const spots = (card: Element): HTMLElement[] => [...card.querySelectorAll<HTMLElement>('a[href], button')];

export function useNoticeFocus(): NoticeFocus {
  /** 초점이 있던 단추의 차례. 카드 자체면 -1. React 는 지운 요소의 blur 를 알리지 않아 없어진 뒤에도 남는다. */
  const at = useRef<number | null>(null);
  useBeforePaint(() => {
    if (at.current === null || document.activeElement !== document.body) return;
    const card = document.querySelector<HTMLElement>('.notice-card');
    const to = card ? spots(card)[at.current] ?? card : AFTER.map((s) => document.querySelector<HTMLElement>(s)).find(Boolean);
    if (!card) at.current = null;
    to?.focus({ preventScroll: true });
  });
  return {
    onFocus: useCallback((e) => { at.current = spots(e.currentTarget).indexOf(e.target); }, []),
    onBlur: useCallback(() => { at.current = null; }, []),
  };
}
