/**
 * components/notice/use-notice-place.ts — 안내 카드를 메뉴의 어디에 어떤 크기로 둘지 잰다
 *
 * 메뉴의 빈 곳에 그대로 두고, 넘치면 그림을 낮추고, 그림을 빼고, 그래도 넘치면 단추 하나로 접는다.
 * 메뉴의 다른 줄은 줄어들지 않는다(frame.css). 그래서 넘치는지는 메뉴의 스크롤 길이로 안다.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useBeforePaint } from '../../hooks/use-before-paint';
import type { Notice } from './NoticeCard';

type Inside = 'full' | 'low' | 'bare' | 'chip';
const SIZES = ['full', 'low', 'bare'] as const;

/** @param words 바뀌면 다시 재는 것(언어, 테마, 메뉴에 든 줄의 수). */
export function useNoticeFit(nav: RefObject<HTMLElement>, notice: Notice | null, slim: boolean, words: string): Inside {
  // null 은 재는 중이다. 카드를 가장 큰 모습으로 그려 놓고, 화면에 보이기 전에 줄인다.
  const [fit, setFit] = useState<Inside | null>(null);
  const key = notice ? [words, notice.title, notice.line, notice.note, notice.picture?.sky, Boolean(notice.link), notice.act?.label, notice.rest?.length].join('\n') : '';
  useBeforePaint(() => { setFit(null); }, [key, slim]);
  useBeforePaint(() => {
    const menu = nav.current;
    const card = menu?.querySelector<HTMLElement>('.notice-card');
    if (fit !== null || !menu || !card) return;
    for (const size of SIZES) {
      card.dataset.fit = size;
      if (menu.scrollHeight <= menu.clientHeight + 1) { setFit(size); return; }
    }
    setFit('chip');
  }, [fit, key, slim, nav]);
  const shown = notice !== null;
  useEffect(() => {
    const menu = nav.current;
    if (!shown || slim || !menu || typeof ResizeObserver === 'undefined') return undefined;
    let first = true;
    const watch = new ResizeObserver(() => {
      if (first) { first = false; return; }
      flushSync(() => setFit(null));
    });
    watch.observe(menu);
    return () => watch.disconnect();
  }, [nav, shown, slim]);
  return slim ? 'chip' : fit ?? 'full';
}

/** 접힌 단추를 눌러 펴는 것. 사용자가 부른 안내는 처음부터 펴져 있다. */
export function useUnfold(notice: Notice | null): { open: boolean; toggle: () => void } {
  const id = notice?.id, asked = Boolean(notice?.asked);
  const [open, setOpen] = useState(asked);
  useBeforePaint(() => { setOpen(asked); }, [id, asked]);
  return { open, toggle: useCallback(() => setOpen((was) => !was), []) };
}
