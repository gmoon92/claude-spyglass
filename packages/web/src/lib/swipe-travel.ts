/**
 * lib/swipe-travel.ts — 두 손가락으로 옆으로 쓸어 뒤로·앞으로. 데스크톱 앱에만 있다(브라우저는 스스로 한다).
 *
 * 옆으로 더 밀 것이 있는 자리에서는 그것을 민다. 한 번 쓸 때 한 번만 간다: 손을 뗀 뒤에도 바퀴의 누름이 이어져, 잠깐 멎어야 새로 쓰는 것으로 본다.
 * 호출 흐름: main.tsx → watchSwipe → electronAPI.navigation.travel → 데스크톱 main.js travel
 */
type Way = 'back' | 'forward';
type Wheel = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'timeStamp' | 'shiftKey' | 'ctrlKey' | 'defaultPrevented' | 'target'>;

/** 이만큼(px) 밀어야 간다. */
const FAR = 160;
/** 이만큼(ms) 멎으면 쓸기가 끝났다. */
const REST = 120;

/** 그쪽으로 더 밀 것이 있나. */
function scrolls(from: EventTarget | null, right: boolean): boolean {
  for (let el = from instanceof Element ? from : null; el; el = el.parentElement) {
    const room = el.scrollWidth - el.clientWidth;
    if (room < 1 || !/auto|scroll/.test(getComputedStyle(el).overflowX)) continue;
    if (right ? el.scrollLeft < room - 1 : el.scrollLeft > 1) return true;
  }
  return false;
}

export function createSwipe(travel: (way: Way) => void): (e: Wheel) => void {
  let last = -Infinity;
  let moved = 0;
  /** 이번 쓸기는 더 보지 않는다: 이미 갔거나, 위아래로 시작했거나, 다른 것을 밀고 있다. */
  let over = false;
  return (e) => {
    if (e.timeStamp - last > REST) { moved = 0; over = false; }
    last = e.timeStamp;
    if (over) return;
    // ⇧ 나 ⌃ 를 누른 바퀴는 옆으로 밀기와 확대다.
    if (e.defaultPrevented || e.shiftKey || e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX) || scrolls(e.target, e.deltaX > 0)) { over = true; return; }
    moved += e.deltaX;
    if (Math.abs(moved) < FAR) return;
    over = true;
    travel(moved < 0 ? 'back' : 'forward');
  };
}

export function watchSwipe(): void {
  const travel = (window as unknown as { electronAPI?: { navigation?: { travel?: (way: Way) => void } } }).electronAPI?.navigation?.travel;
  if (travel) window.addEventListener('wheel', createSwipe(travel), { passive: true });
}
