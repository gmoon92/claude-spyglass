/**
 * lib/reading-height.ts — 창을 닫았다 열거나 앱을 다시 켜면 읽던 높이로 온다. 데스크톱 앱에만 있다.
 *
 * 보던 화면의 주소는 앱이 기억한다(desktop window-state.js). 여기서는 그 주소에서 내려 읽던 칸의 높이만 남긴다.
 * 칸은 첫 클래스 이름으로 안다. 글이 늦게 오므로 그 높이만큼 길어질 때까지 기다렸다 옮기고, 그 전에 사람이 움직이면 그만둔다.
 * 호출 흐름: main.tsx → keepReadingHeight.
 */
import { isInApp } from './in-app';

const KEY = 'spyglass:reading';
/** 이만큼(ms) 멎으면 남긴다. */
const REST = 300;
/** 이만큼(ms)마다 글이 왔나 본다. */
const LOOK = 100;
/** 이만큼(ms) 지나도 글이 짧으면 그만둔다. */
const GIVE_UP = 8000;
/** 잇달아 이만큼 그 높이에 있으면 끝났다. 화면이 처음 서면서 고른 줄이나 맨 위로 옮기는 일이 뒤따른다. */
const SETTLED = 3;

interface Kept { path: string; tops: Record<string, number> }

const here = (): string => location.pathname + location.search;
/** 숨겨 둔 화면의 칸은 높이가 없다. */
const shown = (el: Element): boolean => el.isConnected && el.clientHeight > 0;

function kept(): Kept | null {
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Kept> | null;
    if (typeof found?.path !== 'string' || typeof found.tops !== 'object' || found.tops === null) return null;
    const tops = Object.entries(found.tops).filter(([, top]) => typeof top === 'number' && top > 0);
    return { path: found.path, tops: Object.fromEntries(tops) };
  } catch { return null; }
}

function comeBack({ path, tops }: Kept, done: () => void): void {
  const left = new Map(Object.entries(tops).map(([name, top]) => [name, { top, still: 0 }]));
  const began = Date.now();
  const stop = (): void => {
    clearInterval(timer);
    for (const type of ['wheel', 'pointerdown', 'keydown']) window.removeEventListener(type, stop, true);
    done();
  };
  const look = (): void => {
    if (here() !== path || Date.now() - began > GIVE_UP) { stop(); return; }
    for (const [name, want] of left) {
      const el = [...document.getElementsByClassName(name)].find(shown);
      if (!el || el.scrollHeight - el.clientHeight < want.top) continue;
      if (Math.abs(el.scrollTop - want.top) < 1) want.still += 1;
      else { el.scrollTop = want.top; want.still = 0; }
      if (want.still >= SETTLED) left.delete(name);
    }
    if (left.size === 0) stop();
  };
  const timer = setInterval(look, LOOK);
  for (const type of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(type, stop, { capture: true, passive: true });
}

export function keepReadingHeight(): void {
  if (!isInApp()) return;
  let coming = false;
  let rest: ReturnType<typeof setTimeout> | undefined;
  const keep = (): void => {
    if (coming) return;
    const tops: Record<string, number> = {};
    // 온 스크롤 알림만 믿지 않는다. 다른 창에 가려 그려지지 않는 동안에는 알림이 오지 않는다.
    for (const el of document.body.querySelectorAll('[class]')) {
      const name = el.classList[0];
      if (name && !(name in tops) && el.scrollTop > 0 && shown(el)) tops[name] = Math.round(el.scrollTop);
    }
    try { localStorage.setItem(KEY, JSON.stringify({ path: here(), tops })); } catch { /* 못 남기면 다음에 맨 위에서 연다 */ }
  };
  document.addEventListener('scroll', (e) => {
    if (!(e.target instanceof Element)) return;
    clearTimeout(rest);
    rest = setTimeout(keep, REST);
  }, { capture: true, passive: true });
  window.addEventListener('pagehide', keep);

  const last = kept();
  if (last === null || last.path !== here() || Object.keys(last.tops).length === 0) return;
  coming = true;
  comeBack(last, () => { coming = false; });
}
