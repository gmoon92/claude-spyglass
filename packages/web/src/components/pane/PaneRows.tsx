/**
 * components/pane/PaneRows.tsx — 상세 가운데의 줄. 누르면 가거나(run) 그 자리에서 펼쳐진다(open)
 *
 * 닫힌 줄의 높이는 모두 같고 펼친 줄은 하나뿐이라, 부탁이 수천 개인 대화도 보이는 줄만 그린다.
 * 펼친 줄은 처음 열 때 보이는 자리로 데려온다.
 * 호출 흐름: 화면 → PaneScreen detail.middle → <PaneRows/>.
 */
import { useRef, useState, type ReactElement } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { copyTarget, type CopyValue } from '../../lib/copy-target';
import { usePrivacyMask } from '../../lib/privacy-mask';
import { DRAW_ALL, LINE_HEIGHT, drawnRows, scrollToRow } from './pane-window';
import { useView } from './use-view';

export interface PaneRow {
  id: string;
  name: string;
  why?: string;
  run?: () => void;
  /** 펼치는 줄이면 펼쳤는지. 한 번에 하나만 펼친다. 펼치면 why 대신 lines 가 보인다. */
  open?: boolean;
  lines?: readonly string[];
  /** PaneItem.copy 와 같다. */
  copy?: CopyValue;
}

/** 펼친 줄을 데려올 때 위에 남기는 틈. */
const ABOVE = 24;

export function PaneRows({ rows }: { rows: readonly PaneRow[] }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement | null>(null);
  const openRow = useRef<HTMLDivElement>(null);
  const [openHeight, setOpenHeight] = useState(LINE_HEIGHT);
  const [masked] = usePrivacyMask();
  useBeforePaint(() => { scroller.current = box.current?.closest<HTMLElement>('.pane-detail') ?? null; }, []);

  const long = rows.length > DRAW_ALL;
  const at = rows.findIndex((x) => x.open);
  const extra = at < 0 ? 0 : openHeight - LINE_HEIGHT;
  const view = useView(box, scroller, long, LINE_HEIGHT);
  // 펼친 줄 아래에 있으면 그만큼 덜 내려온 것으로 본다. 펼친 줄이 화면보다 길 때도 그 줄은 늘 그린다.
  const below = at >= 0 && view.scrolled > at * LINE_HEIGHT;
  const drawn = drawnRows(rows.length, below ? Math.max(at * LINE_HEIGHT, view.scrolled - extra) : view.scrolled, view.height, at, LINE_HEIGHT);

  const openId = at < 0 ? null : rows[at].id;
  const followed = useRef<string | null>(null);
  useBeforePaint(() => {
    const tall = openRow.current?.offsetHeight ?? 0;
    if (tall > 0 && tall !== openHeight) setOpenHeight(tall);
  });
  useBeforePaint(() => {
    if (followed.current === openId) return;
    if (openId === null) { followed.current = null; return; }
    const el = scroller.current;
    if (!el || !box.current || el.clientHeight === 0) return;
    followed.current = openId;
    const top = box.current.offsetTop + at * LINE_HEIGHT;
    // 펼친 줄이 이미 보이면 그대로, 아니면 위쪽에 놓는다. 글은 아래로 펼쳐진다.
    if (scrollToRow(top, el.scrollTop, el.clientHeight, LINE_HEIGHT) !== el.scrollTop) el.scrollTop = Math.max(0, top - ABOVE);
  }, [openId]);

  const row = (i: number): ReactElement => {
    const x = rows[i];
    const text = <><span>{x.name}</span><span>{x.open ? null : x.why}</span></>;
    return (
      <div key={x.id} {...copyTarget(x.copy ?? {}, masked)} ref={x.open ? openRow : undefined} data-open={x.open ? '' : undefined} style={long ? { top: i * LINE_HEIGHT + (at >= 0 && i > at ? extra : 0) } : undefined}>
        {x.run ? <button type="button" className="pane-line" aria-expanded={x.open} onClick={x.run}>{text}</button> : <div className="pane-line">{text}</div>}
        {x.open && x.lines?.length ? <ul>{x.lines.map((line, n) => <li key={n}>{line}</li>)}</ul> : null}
      </div>
    );
  };
  return (
    <div ref={box} className={long ? 'pane-lines pane-lines--long' : 'pane-lines'} style={long ? { height: rows.length * LINE_HEIGHT + extra } : undefined}>
      {drawn.map(row)}
    </div>
  );
}
