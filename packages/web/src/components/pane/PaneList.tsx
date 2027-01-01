/**
 * components/pane/PaneList.tsx — 목록 칸의 줄들. 한 줄은 이름과 까닭이다
 *
 * 보이는 줄만 그린다(pane-window). 호출 흐름: PaneScreen → <PaneList/>.
 */
import { useRef, type ReactElement, type RefObject } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { DRAW_ALL, ROW_HEIGHT, drawnRows, scrollToRow } from './pane-window';
import { useView } from './use-view';

export interface PaneItem {
  id: string;
  /** 이름. 가리기가 켜졌으면 가린 이름을 넣는다. */
  name: string;
  /** 짧은 까닭. */
  why: string;
}

export function PaneList({ items, selected, scroller, onSelect }: {
  items: readonly PaneItem[];
  selected: string | null;
  /** 스크롤되는 목록 칸. */
  scroller: RefObject<HTMLElement>;
  onSelect: (id: string) => void;
}): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const at = items.findIndex((x) => x.id === selected);
  const view = useView(box, scroller, items.length > DRAW_ALL, ROW_HEIGHT);

  // 고른 줄이 바뀌었을 때만 따라간다. 새 줄이 들어와 자리가 밀린 것으로는 움직이지 않는다.
  // 숨겼다 다시 보인 화면에서도 effect 가 한 번 더 돈다. 그때 움직이면 보던 자리를 잃는다.
  const followed = useRef<string | null>(null);
  useBeforePaint(() => {
    const el = scroller.current;
    if (followed.current === selected) return;
    followed.current = selected;
    if (!el || !box.current || at < 0) return;
    if (el.clientHeight > 0) {
      const next = scrollToRow(box.current.offsetTop + at * ROW_HEIGHT, el.scrollTop, el.clientHeight);
      if (next !== el.scrollTop) el.scrollTop = next;
    }
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.matches('[data-list-row]') && el.contains(focused)) {
      box.current.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
    }
  }, [selected]);

  return (
    <div ref={box} className="pane-rows" style={{ height: items.length * ROW_HEIGHT }}>
      {drawnRows(items.length, view.scrolled, view.height, at).map((i) => {
        const x = items[i];
        const on = i === at;
        return (
          <button
            key={x.id}
            type="button"
            className="pane-row"
            data-list-row={x.id}
            style={{ top: i * ROW_HEIGHT }}
            aria-current={on ? 'true' : undefined}
            tabIndex={on || (at < 0 && i === 0) ? 0 : -1}
            onClick={() => onSelect(x.id)}
          >
            <b>{x.name}</b>
            <span>{x.why}</span>
          </button>
        );
      })}
    </div>
  );
}
