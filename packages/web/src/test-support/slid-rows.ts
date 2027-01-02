/** test-support/slid-rows.ts — jsdom 에서 줄이 미끄러지는 것을 본다. 줄의 높이는 10 이고 차례대로 놓이며, 모두 화면 안에 있다. */
import { vi } from 'vitest';

/** 미끄러진 줄의 이름이 차례로 쌓인다. 끝나면 stop 을 부른다. */
export function watchSlides(): { slid: string[]; stop: () => void } {
  const slid: string[] = [];
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value(this: HTMLElement, [from]: Keyframe[]) {
    if (this.dataset.slides && from.transform) slid.push(this.dataset.slides);
    return { cancel: () => undefined };
  } });
  const boxes = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const at = [...document.querySelectorAll('[data-slides]')].indexOf(this);
    return at < 0 ? new DOMRect(0, 0, 300, 700) : new DOMRect(0, at * 10, 300, 10);
  });
  return { slid, stop: () => { boxes.mockRestore(); delete (HTMLElement.prototype as { animate?: unknown }).animate; } };
}
