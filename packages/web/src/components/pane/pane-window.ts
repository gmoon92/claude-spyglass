/**
 * components/pane/pane-window.ts — 목록에서 그릴 줄 고르기(순수)
 *
 * 줄 높이가 모두 같아 스크롤 자리만으로 정해진다. 호출 흐름: PaneList · PaneRows → useDrawn → drawnRows(…).
 */

/** 한 줄의 높이. assets/css/window.css 의 .pane-row 와 같아야 한다(pane.test 가 지킨다). */
export const ROW_HEIGHT = 65;
/** 상세 가운데의 줄(.pane-line) 높이. */
export const LINE_HEIGHT = 44;
/** 이보다 짧은 목록은 모두 그린다 — 브라우저의 글 찾기가 그대로 된다. */
export const DRAW_ALL = 60;
/** 빨리 넘길 때 빈 자리가 보이지 않게 위아래로 더 그리는 줄 수. */
const SPARE = 8;

/** 그릴 줄의 차례 번호. keep(고른 줄)은 보이지 않아도 남긴다 — 떼면 초점이 사라진다. */
export function drawnRows(count: number, scrolled: number, height: number, keep: number, row = ROW_HEIGHT): number[] {
  if (count <= DRAW_ALL) return Array.from({ length: count }, (_, i) => i);
  const first = Math.max(0, Math.min(count, Math.floor(scrolled / row) - SPARE));
  const last = Math.max(first, Math.min(count, Math.ceil((scrolled + height) / row) + SPARE));
  const rows = Array.from({ length: last - first }, (_, i) => first + i);
  if (keep < 0 || keep >= count || (keep >= first && keep < last)) return rows;
  return keep < first ? [keep, ...rows] : [...rows, keep];
}

/** 그 줄이 다 보이려면 어디로 스크롤해야 하나. 이미 보이면 그대로. */
export function scrollToRow(top: number, scrolled: number, height: number, row = ROW_HEIGHT): number {
  if (top < scrolled) return top;
  return top + row > scrolled + height ? top + row - height : scrolled;
}
