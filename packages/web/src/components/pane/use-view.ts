/**
 * components/pane/use-view.ts — 긴 목록에서 지금 보이는 자리
 *
 * 호출 흐름: PaneList · PaneRows → useView(…) → pane-window.drawnRows.
 */
import { useCallback, useEffect, useState, type RefObject } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';

/** box 의 맨 위를 0 으로 본 스크롤 자리와 칸의 높이. 짧은 목록(long=false)은 재지 않는다. */
export function useView(box: RefObject<HTMLElement>, scroller: RefObject<HTMLElement>, long: boolean, row: number): { scrolled: number; height: number } {
  const [view, setView] = useState({ scrolled: 0, height: 900 });
  const measure = useCallback(() => {
    const el = scroller.current;
    // 숨은 화면의 높이는 0 이다. 그때 재면 다시 보일 때 빈 목록이 스친다.
    if (!el || !box.current || el.clientHeight === 0) return;
    // 줄 하나보다 작게 움직였으면 그릴 줄이 같다.
    const scrolled = Math.floor((el.scrollTop - box.current.offsetTop) / row) * row;
    const height = el.clientHeight;
    setView((v) => (v.scrolled === scrolled && v.height === height ? v : { scrolled, height }));
  }, [box, scroller, row]);
  // 처음 자리는 그리기 전에 잰다. 늦으면 빈 줄이 한 번 보인다.
  useBeforePaint(() => { if (long) measure(); }, [long, measure]);
  useEffect(() => {
    const el = scroller.current;
    if (!long || !el) return undefined;
    el.addEventListener('scroll', measure, { passive: true });
    const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    size?.observe(el);
    return () => { el.removeEventListener('scroll', measure); size?.disconnect(); };
  }, [long, measure, scroller]);
  return view;
}
