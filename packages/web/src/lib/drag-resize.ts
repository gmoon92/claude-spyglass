/**
 * lib/drag-resize.ts — 너비·높이 손잡이를 끄는 동안의 공통 처리.
 *
 * 끄는 내내 <html> 에 표지를 붙여 문서 전체의 커서를 붙든다(모양은 app-feel.css). 손잡이 밖으로 나가도 커서가 그대로다.
 * 단추를 누른 채 창 밖으로 나가도 이어진다. 놓거나 창이 초점을 잃으면 끝낸다.
 * 창 밖에서 놓은 신호를 놓쳤으면, 단추를 누르지 않은 움직임이 처음 올 때 너비를 바꾸지 않고 끝낸다.
 */
export const DRAG_CURSOR_ATTR = 'data-drag-cursor';

export interface ResizeDragOptions {
  cursor: 'col-resize' | 'row-resize';
  /** 손잡이가 pointerdown 으로 시작하면 'pointer' — 그때는 뒤따르는 마우스 이벤트가 오지 않는다. */
  events?: 'mouse' | 'pointer';
  onMove: (e: MouseEvent) => void;
  /** 끌기가 끝났을 때 한 번 — 저장. 화면이 사라져 취소될 때는 부르지 않는다. */
  onEnd?: () => void;
}

/** 끌기를 시작한다. 돌려주는 함수는 저장 없이 취소한다(언마운트용). 끝난 뒤에 불러도 된다. */
export function startResizeDrag({ cursor, events = 'mouse', onMove, onEnd }: ResizeDragOptions): () => void {
  const root = document.documentElement;
  const move = `${events}move` as 'mousemove';
  const up = `${events}up` as 'mouseup';
  const drag = (e: MouseEvent): void => {
    if (e.buttons === 0) end();
    else onMove(e);
  };
  const stop = (): void => {
    root.removeAttribute(DRAG_CURSOR_ATTR);
    document.removeEventListener(move, drag);
    document.removeEventListener(up, end);
    document.removeEventListener('pointercancel', end);
    window.removeEventListener('blur', end);
  };
  const end = (): void => {
    stop();
    onEnd?.();
  };
  root.setAttribute(DRAG_CURSOR_ATTR, cursor);
  document.addEventListener(move, drag);
  document.addEventListener(up, end);
  if (events === 'pointer') document.addEventListener('pointercancel', end);
  window.addEventListener('blur', end);
  return stop;
}
