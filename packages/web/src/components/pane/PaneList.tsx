/**
 * components/pane/PaneList.tsx — 목록 칸의 줄들. 한 줄은 이름과 까닭이다
 *
 * 보이는 줄만 그린다(pane-window). 호출 흐름: PaneScreen → <PaneList/>.
 */
import { useRef, type ReactElement, type ReactNode } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { copyTarget, type CopyValue } from '../../lib/copy-target';
import { macFileProps } from '../../lib/mac-files';
import { usePrivacyMask } from '../../lib/privacy-mask';
import { DRAW_ALL, ROW_HEIGHT, drawnRows, scrollToRow } from './pane-window';
import { useView } from './use-view';

export interface PaneItem {
  id: string;
  /** 이름. 가리기가 켜졌으면 가린 이름을 넣는다. */
  name: string;
  /** 짧은 까닭. */
  why: string;
  /** 이름 앞의 기호. 글을 못 읽어도 찾아야 하는 줄에만 둔다. */
  mark?: ReactNode;
  /** 맥 앱에서 오른쪽을 눌러 복사할 번호나 경로. 가리는 중에는 붙지 않는다. */
  copy?: CopyValue;
  /** 파일의 줄이면 그 경로. 앱에서 끌어다 놓고 스페이스로 미리 본다. */
  file?: string | null;
}

export function PaneList({ items, selected, onSelect }: {
  items: readonly PaneItem[];
  selected: string | null;
  onSelect: (id: string) => void;
}): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const [masked] = usePrivacyMask();
  const at = items.findIndex((x) => x.id === selected);
  // 부모의 ref 는 처음 그릴 때 이 effect 보다 늦게 채워진다. 스크롤되는 칸을 여기서 찾는다.
  const scroller = useRef<HTMLElement | null>(null);
  useBeforePaint(() => { scroller.current = box.current?.closest<HTMLElement>('.pane-list') ?? null; }, []);

  // 고른 줄이 바뀌었을 때와 그 줄이 처음 나타났을 때만 따라간다. 새 줄이 들어와 자리가 밀린 것으로는 움직이지 않는다.
  // 숨겼다 다시 보인 화면에서도 effect 가 한 번 더 돈다. 그때 움직이면 보던 자리를 잃는다.
  const followed = useRef<string | null>(null);
  useBeforePaint(() => {
    const el = scroller.current;
    if (followed.current === selected || !el || !box.current) return;
    if (at < 0) { followed.current = null; return; }
    if (el.clientHeight > 0) {
      followed.current = selected;
      const next = scrollToRow(box.current.offsetTop + at * ROW_HEIGHT, el.scrollTop, el.clientHeight);
      if (next !== el.scrollTop) el.scrollTop = next;
    }
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.matches('[data-list-row]') && el.contains(focused)) {
      box.current.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
    }
  }, [selected, at < 0]);
  // 데려온 자리를 잰다. 먼저 재면 그 둘레가 한 번 비어 보인다.
  const view = useView(box, scroller, items.length > DRAW_ALL, ROW_HEIGHT);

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
            {...copyTarget(x.copy ?? {}, masked)}
            {...(x.file && !masked ? macFileProps(x.file) : {})}
            style={{ top: i * ROW_HEIGHT }}
            aria-current={on ? 'true' : undefined}
            tabIndex={on || (at < 0 && i === 0) ? 0 : -1}
            onClick={() => onSelect(x.id)}
          >
            {x.mark}
            <b>{x.name}</b>
            <span>{x.why}</span>
          </button>
        );
      })}
    </div>
  );
}
