/** reading-height.test.ts — 창을 다시 열면 읽던 높이로 온다 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keepReadingHeight } from '../reading-height';

const KEY = 'spyglass:reading';
let long = 0;
let off: Array<() => void> = [];

/** 내려 읽는 칸 하나. 글의 길이는 long 이 정한다. */
function box(name: string, height = 500): HTMLElement {
  const el = document.createElement('section');
  el.className = `${name} more`;
  Object.defineProperties(el, { clientHeight: { value: height }, scrollHeight: { get: () => long } });
  return document.body.appendChild(el);
}
const scroll = (el: HTMLElement, top: number): void => { el.scrollTop = top; el.dispatchEvent(new Event('scroll')); };
const kept = (): unknown => JSON.parse(localStorage.getItem(KEY) ?? 'null');

beforeEach(() => {
  vi.useFakeTimers();
  long = 3000;
  vi.stubGlobal('electronAPI', {});
  history.replaceState(null, '', '/history/a?turn=3');
  // 시험마다 새 창처럼: 앞의 시험이 붙인 것을 뗀다
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, 'addEventListener').mockImplementation((type: string, run: EventListenerOrEventListenerObject, how?: boolean | AddEventListenerOptions) => {
      add(type, run, how);
      off.push(() => target.removeEventListener(type, run, how));
    });
  }
});
afterEach(() => {
  off.forEach((run) => run());
  off = [];
  document.body.replaceChildren();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('멎으면 보이는 칸마다 높이를 남기고, 숨긴 화면의 칸은 남기지 않는다', () => {
  keepReadingHeight();
  scroll(box('list'), 240);
  scroll(box('body'), 900);
  scroll(box('hidden', 0), 70);
  expect(kept()).toBeNull();
  vi.advanceTimersByTime(300);
  expect(kept()).toEqual({ path: '/history/a?turn=3', tops: { list: 240, body: 900 } });
});

it('스크롤 알림이 오지 않은 채 꺼져도 그때의 높이를 남긴다', () => {
  keepReadingHeight();
  box('body').scrollTop = 169;
  window.dispatchEvent(new Event('pagehide'));
  expect(kept()).toEqual({ path: '/history/a?turn=3', tops: { body: 169 } });
});

it('글이 그만큼 길어지면 옮기고, 그 뒤에 맨 위로 돌아가도 다시 옮긴다', () => {
  localStorage.setItem(KEY, JSON.stringify({ path: '/history/a?turn=3', tops: { body: 900 } }));
  long = 600;
  const el = box('body');
  keepReadingHeight();
  vi.advanceTimersByTime(1000);
  expect(el.scrollTop).toBe(0);
  long = 3000;
  vi.advanceTimersByTime(100);
  expect(el.scrollTop).toBe(900);
  el.scrollTop = 0;
  vi.advanceTimersByTime(100);
  expect(el.scrollTop).toBe(900);
  vi.advanceTimersByTime(1000);
  el.scrollTop = 0;
  vi.advanceTimersByTime(1000);
  expect(el.scrollTop).toBe(0);
});

it('글이 오기 전에 창을 닫아도 남긴 높이를 지우지 않는다', () => {
  const last = { path: '/history/a?turn=3', tops: { body: 900 } };
  localStorage.setItem(KEY, JSON.stringify(last));
  long = 600;
  box('body');
  keepReadingHeight();
  window.dispatchEvent(new Event('pagehide'));
  expect(kept()).toEqual(last);
});

it('사람이 먼저 움직였거나, 다른 주소로 열었거나, 앱이 아니면 옮기지 않는다', () => {
  const at = (path: string): HTMLElement => {
    localStorage.setItem(KEY, JSON.stringify({ path, tops: { body: 900 } }));
    document.body.replaceChildren();
    const el = box('body');
    keepReadingHeight();
    return el;
  };
  const moved = at('/history/a?turn=3');
  window.dispatchEvent(new Event('wheel'));
  vi.advanceTimersByTime(1000);
  expect(moved.scrollTop).toBe(0);
  const other = at('/history/b');
  vi.advanceTimersByTime(1000);
  expect(other.scrollTop).toBe(0);
  vi.unstubAllGlobals();
  const browser = at('/history/a?turn=3');
  vi.advanceTimersByTime(1000);
  expect(browser.scrollTop).toBe(0);
});
