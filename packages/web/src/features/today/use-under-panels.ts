/**
 * features/today/use-under-panels.ts — 아래의 줄과 카드가 패널보다 밑에 있으면 패널의 밑까지 너비를 넓힌다
 *
 * 패널의 높이는 켠 것과 그 안의 값에 달려 있어 CSS 만으로는 모른다. 넓혀도 줄의 높이와 자리는 그대로라 다시 재지 않는다.
 */
import type { RefObject } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';

/** 패널의 그림자에 닿지 않을 사이. */
const CLEAR = 8;

/** 미끄러지는 중이어도(hooks/use-settling.ts) 다 선 뒤의 밑이다. 보이는 자리로 재면 옛 자리를 읽고, 크기는 그대로라 다시 재지도 않는다. */
const bottomOf = (panel: HTMLElement): number =>
  (panel.offsetParent?.getBoundingClientRect().top ?? 0) + panel.offsetTop + panel.offsetHeight - (panel.parentElement?.scrollTop ?? 0);

/** @param shown 줄과 패널이 바뀌면 달라지는 글. 달라지면 새로 선 것을 다시 지켜본다. */
export function useUnderPanels(dock: RefObject<HTMLElement>, shown: string): void {
  useBeforePaint(() => {
    const panels = [...document.querySelectorAll<HTMLElement>('.panels:not([data-over]) > [data-panel]')];
    const rows = dock.current ? [...dock.current.children] as HTMLElement[] : [];
    const measure = (): void => {
      const low = Math.max(0, ...panels.map(bottomOf));
      for (const row of rows) row.toggleAttribute('data-wide', low > 0 && row.getBoundingClientRect().top > low + CLEAR);
    };
    measure();
    const sizes = new ResizeObserver(measure);
    for (const el of [document.documentElement, ...panels, ...rows]) sizes.observe(el);
    return () => sizes.disconnect();
  }, [dock, shown]);
}
