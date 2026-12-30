import { afterEach, describe, expect, it, vi } from 'vitest';
import { DRAG_CURSOR_ATTR, startResizeDrag } from '../drag-resize';

const held = (): string | null => document.documentElement.getAttribute(DRAG_CURSOR_ATTR);
const mouse = (type: string, init: MouseEventInit = {}): MouseEvent => new MouseEvent(type, { bubbles: true, buttons: 1, ...init });
let cancel: (() => void) | null = null;
afterEach(() => { cancel?.(); cancel = null; });

describe('너비·높이 끌기', () => {
  it('끄는 내내 문서 전체의 커서를 붙들고, 놓으면 되돌린다', () => {
    const onMove = vi.fn();
    const onEnd = vi.fn();
    cancel = startResizeDrag({ cursor: 'col-resize', onMove, onEnd });
    expect(held()).toBe('col-resize');
    document.body.dispatchEvent(mouse('mousemove', { clientX: 40 }));
    expect(onMove).toHaveBeenCalledTimes(1);
    document.dispatchEvent(mouse('mouseup', { buttons: 0 }));
    expect(held()).toBeNull();
    expect(onEnd).toHaveBeenCalledTimes(1);
    document.body.dispatchEvent(mouse('mousemove'));
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['창이 초점을 잃으면', () => window.dispatchEvent(new Event('blur'))],
    ['창 밖에서 놓고 돌아오면', () => document.dispatchEvent(mouse('mousemove', { buttons: 0, clientX: 40 }))],
  ])('%s 끝내고 되돌린다', (_name, leave) => {
    const onMove = vi.fn();
    const onEnd = vi.fn();
    cancel = startResizeDrag({ cursor: 'row-resize', onMove, onEnd });
    leave();
    expect(held()).toBeNull();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onMove).not.toHaveBeenCalled();
  });

  it('단추를 누른 채 창 밖으로 나가도 이어진다', () => {
    const onMove = vi.fn();
    const onEnd = vi.fn();
    cancel = startResizeDrag({ cursor: 'col-resize', onMove, onEnd });
    document.documentElement.dispatchEvent(new MouseEvent('mouseleave', { buttons: 1 }));
    document.dispatchEvent(mouse('mousemove', { clientX: -30 }));
    expect(held()).toBe('col-resize');
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('끄는 중에 화면이 사라져도 커서가 남지 않는다', () => {
    const onEnd = vi.fn();
    startResizeDrag({ cursor: 'col-resize', onMove: vi.fn(), onEnd })();
    expect(held()).toBeNull();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('포인터로 끄는 곳은 포인터 이벤트를 따른다', () => {
    const onMove = vi.fn();
    cancel = startResizeDrag({ cursor: 'col-resize', events: 'pointer', onMove });
    document.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 1, clientX: 9 }));
    expect(onMove).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }));
    expect(held()).toBeNull();
  });
});
