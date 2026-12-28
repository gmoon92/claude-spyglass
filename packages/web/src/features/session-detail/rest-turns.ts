/**
 * features/session-detail/rest-turns.ts — 숨겼다 다시 보이는 턴 목록에서 보이는 줄만 배치하게 한다.
 *
 * 왜: 화면을 숨기면(app/KeepScreens, display:none) 브라우저가 배치를 버린다. 턴 수천 줄을 다시 보일 때마다 모두 배치하느라 멈췄다.
 * 숨기 직전에 줄마다 표시(data-rest)를 달면 CSS(content-visibility: auto)가 보이지 않는 줄의 속을 건너뛴다. 그 줄의 높이는
 * 브라우저가 기억한 실제 높이(contain-intrinsic-size: auto)라 스크롤 자리와 읽던 줄이 그대로다.
 *
 * 기억한 높이가 틀려지면 표시를 떼고 읽던 자리를 맞춘다. 그대로 두면 스크롤해 다가갔을 때 보던 줄이 밀린다:
 *  - 줄의 내용이 바뀌었다 — 그 줄만. 목록의 폭이 바뀌었다 — 모든 줄.
 *  - 속을 아직 안 그린 줄(use-filled-turns)은 처음부터 표시하지 않는다.
 *
 * 호출 흐름: use-tab-scroll → beforeHide(폭을 잰다) → useWhenHidden → restTurns
 */
import { markRows, settleRows } from '../../lib/reading-place';

const RESTING = '[data-rest]';
const watches = new WeakMap<HTMLElement, () => void>();

function wake(list: HTMLElement, rows: Iterable<Element>): void {
  const marks = markRows(list, list) ?? [];
  for (const row of rows) row.removeAttribute('data-rest');
  settleRows(list, list, marks);
}

function watch(list: HTMLElement, width: number): () => void {
  const size = new ResizeObserver(() => {
    if (list.clientWidth === 0 || list.clientWidth === width) return; // 숨어 있는 동안의 0 은 바뀐 것이 아니다
    stop();
    wake(list, list.querySelectorAll(RESTING));
  });
  const content = new MutationObserver((changes) => {
    const rows = new Set<Element>();
    for (const { target } of changes) {
      const row = (target instanceof Element ? target : target.parentElement)?.closest(RESTING);
      if (row) rows.add(row);
    }
    if (rows.size > 0) wake(list, rows);
  });
  const stop = (): void => { size.disconnect(); content.disconnect(); };
  size.observe(list);
  content.observe(list, { subtree: true, childList: true, characterData: true, attributeFilter: ['class'] });
  return stop;
}

/** @param width 숨기 직전의 목록 폭 — 줄마다 기억한 높이가 이 폭의 것이다. 0 이면 배치된 적이 없다. */
export function restTurns(list: HTMLElement, width: number): void {
  if (width === 0) return;
  watches.get(list)?.();
  for (const row of list.querySelectorAll('[data-turn]:not([aria-busy])')) row.setAttribute('data-rest', '');
  watches.set(list, watch(list, width));
}
