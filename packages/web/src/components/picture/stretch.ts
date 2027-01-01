/**
 * components/picture/stretch.ts — 창을 끄는 동안의 그림. 그려 둔 것을 늘이고 줄이기만 하고, 손이 멈추면 그 크기로 한 번 그린다
 *
 * 크기마다 다시 그리면 장마다 수십 밀리초가 들어 창이 손을 못 따라온다. 옛 그림을 베껴 겹치는 것도 그 순간에 창이 멎어 하지 않는다.
 * 창이 아니라 판이나 상세 때문에 그림 칸이 바뀐 것은 한 번뿐이라 여기를 지나지 않는다.
 */

/** base.css 의 --settle, --stretch 와 같다(시험이 견준다). */
export const WINDOW = { settle: 140, stretch: 1.15 } as const;

interface Box { width: number; height: number }

/** 창 하나에 하나. 그림이 여럿이어도 손이 멈춘 것은 함께 안다. */
const drag = { on: false, timer: 0, tell: new Set<() => void>() };

function moved(): void {
  drag.on = true;
  clearTimeout(drag.timer);
  drag.timer = window.setTimeout(() => { drag.on = false; drag.tell.forEach((tell) => tell()); }, WINDOW.settle);
}

export const dragging = (): boolean => drag.on;

/** 손이 멈추면 부른다. */
export function watchDrag(settled: () => void): () => void {
  if (drag.tell.size === 0) window.addEventListener('resize', moved);
  drag.tell.add(settled);
  return () => {
    drag.tell.delete(settled);
    if (drag.tell.size > 0) return;
    window.removeEventListener('resize', moved);
    clearTimeout(drag.timer);
    drag.on = false;
  };
}

/** 너무 늘어나면 흐려 보여 끄는 중에도 다시 그린다. */
export const tooFar = (drawn: Box, now: Box): boolean => {
  const [x, y] = [now.width / drawn.width, now.height / drawn.height];
  return Math.max(x, y, 1 / x, 1 / y) > WINDOW.stretch;
};

/** 그려 둔 판을 지금 칸에 맞춘다. 둥근 그림(round)은 모양을 지키고 가운데에 선다. --k 는 손잡이가 함께 옮겨 갈 배율이다. */
export function stretchTo(stage: HTMLElement, drawn: Box, now: Box, round: boolean): void {
  const board = stage.firstElementChild as HTMLElement | null;
  if (!board) return;
  const [x, y] = [now.width / drawn.width, now.height / drawn.height];
  const k = Math.min(x, y);
  board.style.transformOrigin = '0 0';
  board.style.transform = round ? `translate(${(now.width - drawn.width * k) / 2}px, ${(now.height - drawn.height * k) / 2}px) scale(${k})` : `scale(${x}, ${y})`;
  if (round) stage.parentElement?.style.setProperty('--k', String(k));
}

export function unstretch(stage: HTMLElement): void {
  (stage.firstElementChild as HTMLElement | null)?.style.removeProperty('transform');
  stage.parentElement?.style.removeProperty('--k');
}
