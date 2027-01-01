/** swipe-travel.test.ts — 두 손가락으로 쓸어 뒤로·앞으로 */
import { beforeEach, expect, it, vi } from 'vitest';
import { createSwipe } from '../swipe-travel';

const travel = vi.fn();
let swipe = createSwipe(travel);
let now = 0;
/** 16ms 마다 한 번씩 dx 만큼 times 번. */
const push = (dx: number, times: number, over: object = {}): void => {
  for (let i = 0; i < times; i += 1) { now += 16; swipe({ deltaX: dx, deltaY: 0, timeStamp: now, shiftKey: false, ctrlKey: false, defaultPrevented: false, target: document.body, ...over }); }
};
beforeEach(() => { travel.mockClear(); swipe = createSwipe(travel); now = 0; });

it('왼쪽으로 밀면 뒤로, 오른쪽으로 밀면 앞으로', () => {
  push(-20, 10);
  now += 500;
  push(20, 10);
  expect(travel.mock.calls).toEqual([['back'], ['forward']]);
});

it('한 번 쓸면 손을 뗀 뒤의 누름이 이어져도 한 번만 간다', () => {
  push(-40, 60);
  expect(travel).toHaveBeenCalledTimes(1);
});

it('조금 밀었거나, 위아래로 밀었거나, ⇧ 를 눌렀으면 가지 않는다', () => {
  push(-10, 5);
  now += 500;
  push(-20, 20, { deltaY: 30 });
  now += 500;
  push(-20, 20, { shiftKey: true });
  expect(travel).not.toHaveBeenCalled();
});

it('옆으로 더 밀 것이 있으면 그것을 민다. 끝에 닿은 뒤 새로 쓸면 간다', () => {
  const box = document.createElement('div');
  box.style.overflowX = 'auto';
  Object.defineProperties(box, { scrollWidth: { value: 500 }, clientWidth: { value: 100 } });
  document.body.append(box);
  box.scrollLeft = 50;
  push(-20, 20, { target: box });
  expect(travel).not.toHaveBeenCalled();
  box.scrollLeft = 0;
  push(-20, 20, { target: box });
  expect(travel).not.toHaveBeenCalled();
  now += 500;
  push(-20, 20, { target: box });
  expect(travel).toHaveBeenCalledWith('back');
  box.remove();
});
