/**
 * lib/reading-place.tsx — 목록 위에 새 행이 더해져도 읽던 행이 그 자리에 있게 한다
 *
 * 규칙:
 *  - 맨 위를 보고 있으면 아무것도 하지 않는다 — 새 행이 위에 나타난다.
 *  - 내려 읽는 중이면 보이던 행들이 밀린 만큼 스크롤을 옮긴다. 여러 행이 서로 다르게 움직이면(차례가 바뀌는 세션 목록)
 *    가장 많은 행이 움직인 만큼만 옮긴다 — 맨 위로 뛴 행 하나를 따라가지 않는다.
 *  - 보이던 행이 모두 사라졌으면(목록 뒤에서 잘림) 그대로 둔다.
 *
 * 브라우저의 overflow-anchor 는 쓰지 않는다 — 표의 고정 머리(sticky)가 있으면 기준 행을 잘못 잡을 수 있고, 둘이 함께 움직이면
 * 두 번 밀린다. 쓰는 상자는 CSS 에서 overflow-anchor: none 으로 둔다.
 *
 * 호출 흐름: 목록을 그리는 컴포넌트 → <ReadingPlace box rowsIn resetKey/>. 상세 탭을 다녀올 때는 use-tab-scroll 이 markRows·settleRows 를 쓴다.
 */
import { Component, useRef, useState, type RefObject } from 'react';
import { ScreenContext, useScreenEffect, type ScreenState } from './screen-visible';

/** 보이던 행 하나 — top 은 상자 위끝에서의 거리. */
interface RowMark {
  el: Element;
  key: string;
  top: number;
}
export type RowMarks = readonly RowMark[];

/** 이만큼(반 행)까지 내려간 것은 맨 위로 본다 — 실수로 조금 움직였다고 새 행이 숨으면 목록이 멈춘 것처럼 보인다. */
const TOP_PX = 20;

/** 내려 읽는 중인가. 자리를 지키는 곳은 모두 이 기준을 쓴다. */
export const isReading = (scrollTop: number): boolean => scrollTop > TOP_PX;

const rowKey = (el: Element): string => {
  const d = (el as HTMLElement).dataset;
  return d.requestId || d.turn || d.sessionId || '';
};

/**
 * 상자마다 마지막으로 옮기고 남은 어긋남. 창 확대가 100% 가 아니면 브라우저가 scrollTop 을 반올림해 딱 맞게 옮기지 못한다.
 * 옮긴 자리를 그대로 새 기준으로 삼으면 새 행마다 그만큼 쌓이므로, 사용자가 스크롤하기 전까지는 어긋나기 전의 자리를 적는다.
 */
const leftovers = new WeakMap<HTMLElement, { scrollTop: number; px: number }>();

/** 지금 보이는 행들의 자리. 맨 위면 빈 배열, 상자가 숨어 있어 잴 수 없으면 null. */
export function markRows(box: HTMLElement, list: Element): RowMarks | null {
  const frame = box.getBoundingClientRect();
  if (frame.height === 0) return null;
  if (!isReading(box.scrollTop)) return [];
  const rows = list.children;
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) { // 행은 위에서 아래로 놓이므로 처음 보이는 행을 반씩 좁혀 찾는다
    const mid = (lo + hi) >> 1;
    if (rows[mid]!.getBoundingClientRect().bottom > frame.top) hi = mid;
    else lo = mid + 1;
  }
  const leftover = leftovers.get(box);
  // 브라우저가 나중에 소수 자리를 한 번 더 다듬은 것(0.5px 안)은 사용자가 스크롤한 것으로 보지 않는다.
  const drift = leftover ? box.scrollTop - leftover.scrollTop : 0;
  const off = leftover && Math.abs(drift) < 0.5 ? leftover.px - drift : 0;
  const marks: RowMark[] = [];
  for (let i = lo; i < rows.length; i += 1) {
    const el = rows[i]!;
    const { top } = el.getBoundingClientRect();
    if (top >= frame.bottom) break;
    const key = rowKey(el);
    if (key) marks.push({ el, key, top: top - frame.top - off });
  }
  return marks;
}

/** 적어 둔 행들이 다시 그 자리에 오게 스크롤을 옮긴다. */
export function settleRows(box: HTMLElement, list: Element, marks: RowMarks): void {
  if (marks.length === 0) return;
  const frame = box.getBoundingClientRect();
  if (frame.height === 0) return;
  let byKey: Map<string, Element> | null = null;
  const find = (m: RowMark): Element | undefined => {
    if (list.contains(m.el) && rowKey(m.el) === m.key) return m.el;
    byKey ??= new Map(Array.from(list.children, (el) => [rowKey(el), el]));
    return byKey.get(m.key);
  };
  const moves = new Map<number, { px: number; rows: number }>();
  for (const m of marks) {
    const el = find(m);
    if (!el) continue;
    const px = el.getBoundingClientRect().top - frame.top - m.top;
    const same = moves.get(Math.round(px));
    if (same) same.rows += 1;
    else moves.set(Math.round(px), { px, rows: 1 });
  }
  let best: { px: number; rows: number } | null = null;
  for (const move of moves.values()) if (!best || move.rows > best.rows) best = move;
  if (!best) return;
  const from = box.scrollTop;
  if (Math.abs(best.px) >= 0.5) box.scrollTop += best.px;
  const px = best.px - (box.scrollTop - from);
  // 1px 이 넘게 남은 것은 반올림이 아니라 목록 끝에 닿은 것이다.
  leftovers.set(box, { scrollTop: box.scrollTop, px: Math.abs(px) <= 1 ? px : 0 });
}

export interface ReadingPlaceProps {
  /** 스크롤하는 상자. */
  box: RefObject<HTMLElement | null>;
  /** 행의 부모 — 상자 안의 표 본문이면 'tbody', 비우면 상자 자신. */
  rowsIn?: string;
  /** 필터·정렬처럼 목록이 통째로 바뀌는 값. 바뀐 그리기에서는 자리를 지키지 않는다. */
  resetKey?: string;
}

/** 행과 같은 부모가 그려야 한다 — 행이 바뀌는 그리기마다 바뀌기 직전의 자리를 재기 때문이다(그래서 class 다). */
export class ReadingPlace extends Component<ReadingPlaceProps> {
  static contextType = ScreenContext;
  declare context: ScreenState;

  private marks: RowMarks = [];
  private box: HTMLElement | null = null;

  componentDidMount(): void { this.settle(); } // 숨겨 두었던 화면(app/KeepScreens)이 다시 보일 때도 온다

  getSnapshotBeforeUpdate(prev: ReadingPlaceProps): null {
    const at = this.nodes();
    // 숨은 동안에는 잴 수 없다 — 숨기 직전 그리기에서 잰 자리를 그대로 둔다.
    if (at) this.marks = markRows(at.box, at.list) ?? this.marks;
    if (prev.resetKey !== this.props.resetKey) this.marks = [];
    return null;
  }

  componentDidUpdate(): void {
    // 숨는 중에는 새 화면의 틀로 폭이 이미 바뀌어 있다. 다시 보일 때 componentDidMount 가 맞춘다.
    if (this.context.visible) this.settle();
  }

  private nodes(): { box: HTMLElement; list: Element } | null {
    // 화면이 숨으면 React 가 ref 를 비우고, 다시 보일 때 이 부품보다 늦게 채울 수 있다. DOM 은 그대로라 적어 둔 상자를 쓴다.
    const box = (this.box = this.props.box.current ?? this.box);
    const list = box && this.props.rowsIn ? box.querySelector(this.props.rowsIn) : box;
    return box && list ? { box, list } : null;
  }

  private settle(): void {
    const at = this.nodes();
    if (at) settleRows(at.box, at.list, this.marks);
  }

  render(): null { return null; }
}

/** 내려 읽기 시작할 때 맨 위에 있던 행. */
export interface ReadSince {
  resetKey: string;
  head: string;
}

/**
 * 내려 읽는 동안 위에 더해진 행 수. 맨 위로 돌아오면 0 이다.
 * @param keep 부품이 떼어졌다 다시 붙어도(상세 탭) 이어서 셀 때 적어 두는 곳.
 */
export function useUnseenRows(
  box: RefObject<HTMLElement | null>, rows: ReadonlyArray<{ id?: unknown }>, resetKey: string, keep?: { since: ReadSince | null },
): { reading: boolean; count: number } {
  const [since, setSince] = useState<ReadSince | null>(keep?.since ?? null);
  const head = useRef('');
  head.current = String(rows[0]?.id ?? '');
  useScreenEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const look = (): void => setSince((cur) => {
      const next = !isReading(el.scrollTop) ? null : cur?.resetKey === resetKey ? cur : { resetKey, head: head.current };
      if (keep) keep.since = next;
      return next;
    });
    look();
    el.addEventListener('scroll', look, { passive: true });
    return () => el.removeEventListener('scroll', look);
  }, [box, resetKey, keep]);
  if (!since || since.resetKey !== resetKey) return { reading: false, count: 0 };
  const at = since.head ? rows.findIndex((r) => String(r.id) === since.head) : 0;
  return { reading: true, count: at < 0 ? rows.length : at }; // 그 행이 뒤에서 잘려 나갔으면 지금 있는 행이 모두 새것이다
}
