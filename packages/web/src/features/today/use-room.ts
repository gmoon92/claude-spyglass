/**
 * features/today/use-room.ts — 그림의 값이 놓일 안쪽. 왼쪽 위의 글과 아래의 카드가 차지한 높이를 재어 뺀다
 *
 * 그림은 창 끝까지 번지고 값만 이 안쪽에 선다. 글이 길어지거나 창이 바뀌면 다시 잰다.
 * 아래에 무엇이 서는지 알기 전에 그림이 서면, 비워 둔 자리(Dock.tsx)에 아무것도 오지 않아도 그대로 둔다. 땅이 한 번 내려가지 않게 하는 것이다.
 */
import { useRef, useState, type RefObject } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { PLACE } from '../../components/frame/use-frame';
import type { Box, Corner, Inset } from '../../themes/types';

/** 글이나 카드가 없을 때 그림 위에 두는 사이. */
const BARE_TOP = PLACE.bar + 20;
/** 그림 밑에 시각을 적는 자리. */
const AXIS = 46;
/** 둥근 시계는 글의 밑이 아니라 옆에 서고, 시각을 둘레에 적는다. besideAsk 는 글의 왼쪽 8, 글의 너비 240(today.css), 그림과의 사이 24 다. */
const ROUND = { beside: 150, besideAsk: 272, top: PLACE.bar + 8, axis: 24 } as const;

interface Measured { leadEnd: number; leadRight: number; titleEnd: number; dock: number; over: Box | undefined; corner: Corner | undefined }

const NONE: Measured = { leadEnd: 0, leadRight: 0, titleEnd: 0, dock: 0, over: undefined, corner: undefined };
const sameBox = (a: Box | undefined, b: Box | undefined): boolean => a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom);
const sameCorner = (a: Corner | undefined, b: Corner | undefined): boolean => a?.reach === b?.reach && a?.bottom === b?.bottom;
const same = (a: Measured, b: Measured): boolean => a.leadEnd === b.leadEnd && a.leadRight === b.leadRight && a.titleEnd === b.titleEnd && a.dock === b.dock && sameBox(a.over, b.over) && sameCorner(a.corner, b.corner);

/** 글자와 단추가 실제로 차지한 네모. 칸은 글보다 넓다. 그림과 같은 자리(.today)에서 잰다. */
function wordsBox(box: HTMLElement): Box | undefined {
  const seen: DOMRect[] = Array.from(box.querySelectorAll('button, code'), (el) => el.getBoundingClientRect());
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walk.nextNode()) {
    range.selectNodeContents(walk.currentNode);
    const at = range.getBoundingClientRect?.();
    if (at) seen.push(at);
  }
  const drawn = seen.filter((r) => r.width > 0 && r.height > 0);
  const from = box.offsetParent?.getBoundingClientRect();
  if (!drawn.length || !from) return undefined;
  return {
    left: Math.floor(Math.min(...drawn.map((r) => r.left)) - from.left), top: Math.floor(Math.min(...drawn.map((r) => r.top)) - from.top),
    right: Math.ceil(Math.max(...drawn.map((r) => r.right)) - from.left), bottom: Math.ceil(Math.max(...drawn.map((r) => r.bottom)) - from.top),
  };
}

/** 오른쪽 위의 한도 줄이 실제로 차지한 모서리. */
function cornerOf(line: HTMLElement): Corner | undefined {
  const words = wordsBox(line);
  return words && { reach: line.offsetParent!.clientWidth - words.left, bottom: words.bottom };
}

/** 지금 지켜보는 칸들. */
interface Watched { lead: HTMLElement | null; dock: HTMLElement | null; blank: HTMLElement | null; limits: HTMLElement | null; key: string; stop: () => void }

/**
 * @param blank 볼 기록이 없을 때 가운데에 서는 글.
 * @param limits 오른쪽 위의 한도 줄. 이것을 비킬 것이 없는 테마에는 넘기지 않는다.
 * @param shown 글과 카드의 모양이 바뀌면 달라지는 글. 달라지면 그리기 전에 다시 잰다.
 * @param round 둥근 그림을 그리는 테마인가.
 * @param docked 아래에 선 것이 바뀌면 달라지는 글. 무엇이 설지 아직 모르면 null.
 * @param drawn 그림이 그릴 값을 받았나.
 */
export function useRoom(
  { lead, dock, blank, limits }: { lead: RefObject<HTMLElement>; dock: RefObject<HTMLElement>; blank: RefObject<HTMLElement>; limits?: RefObject<HTMLElement> }, frame: Inset,
  { shown, round, asked, docked, drawn }: { shown: string; round: boolean; asked: boolean; docked: string | null; drawn: boolean },
): Inset {
  const [m, setM] = useState<Measured>(NONE);
  const watched = useRef<Watched | null>(null);
  /** 그림이 먼저 서며 비워 둔 높이와, 그 뒤에 선 것. 선 것이 또 바뀌면 비워 둔 것을 거둔다. */
  const kept = useRef<{ height: number; docked: string | null }>({ height: 0, docked: null });
  // 되감기를 시작하고 끝낼 때처럼 글의 칸이 새것으로 바뀌면 그것을 지켜본다. 옛 칸을 보고 있으면 옛 글의 높이가 남는다.
  useBeforePaint(() => {
    const was = watched.current;
    const line = limits?.current ?? null;
    const key = [shown, frame.left, frame.right, docked, drawn].join();
    if (was && was.key === key && was.lead === lead.current && was.dock === dock.current && was.blank === blank.current && was.limits === line) return;
    was?.stop();
    // 카드가 바뀌는 동안에도 잠깐 null 이 된다. 그때는 앞에 선 것을 그대로 기억한다.
    if (docked !== null) {
      if (kept.current.docked !== null && kept.current.docked !== docked) kept.current.height = 0;
      kept.current.docked = docked;
    }
    const measure = (): void => {
      const stands = dock.current?.offsetHeight ?? 0;
      if (kept.current.docked === null && drawn) kept.current.height = Math.max(kept.current.height, stands);
      const top = lead.current;
      const title = top?.querySelector('h1');
      const words = top ?? blank.current;
      const next: Measured = {
        leadEnd: top ? top.offsetTop + top.offsetHeight : 0, leadRight: top ? top.offsetLeft + top.offsetWidth : 0,
        titleEnd: top && title ? top.offsetTop + title.offsetTop + title.offsetHeight : 0, dock: dock.current ? Math.max(stands, kept.current.height) : 0,
        over: words ? wordsBox(words) : undefined, corner: line ? cornerOf(line) : undefined,
      };
      // 한도의 수만 바뀌면 글의 네모는 같은 객체로 둔다. 그림은 객체가 바뀌면 다시 선다.
      setM((old) => (same(old, next) ? old : { ...next, over: sameBox(old.over, next.over) ? old.over : next.over }));
    };
    measure();
    const sizes = new ResizeObserver(measure);
    for (const el of [lead.current, dock.current, blank.current, line]) if (el) sizes.observe(el);
    watched.current = { lead: lead.current, dock: dock.current, blank: blank.current, limits: line, key, stop: () => sizes.disconnect() };
  });
  useBeforePaint(() => () => { watched.current?.stop(); watched.current = null; }, []);

  const bottom = (m.dock ? m.dock + PLACE.gap : 0) + (round ? ROUND.axis : AXIS);
  if (round) {
    return { left: frame.left + (asked ? ROUND.besideAsk : ROUND.beside), right: frame.right, top: asked && m.titleEnd ? m.titleEnd + PLACE.gap : ROUND.top, bottom, over: m.over };
  }
  return { left: frame.left, right: frame.right, top: m.leadEnd ? m.leadEnd + PLACE.gap : BARE_TOP, bottom, text: m.leadRight, say: m.leadEnd ? m.over?.right ?? 0 : 0, over: m.over, corner: m.corner };
}
