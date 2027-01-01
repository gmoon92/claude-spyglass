/**
 * components/picture/surroundings.ts — 그림이 얼마나 큰가, 몇 시인가. 얼마나 빨리 움직이나는 pace.ts.
 * 부르는 화면에 기대지 않아 메뉴 막대의 작은 창에서도 그대로 돈다.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { dragging, stretchTo, tooFar, unstretch, watchDrag } from './stretch';

const mediaOf = (query: string): MediaQueryList | null => (typeof window.matchMedia === 'function' ? window.matchMedia(query) : null);

export interface Size { width: number; height: number }

/**
 * 배율이 다른 모니터로 옮기면 같은 크기라도 새 객체를 준다 — 다시 그려야 또렷하다.
 * 숨은 동안(0)과 어느 쪽이든 least 보다 작은 동안에는 앞의 크기를 지킨다.
 * shape 를 주면 창을 끄는 동안 크기를 바꾸지 않고 그려 둔 판을 늘인다(stretch.ts). 손이 멈추면 새 객체를 준다.
 */
export function useSize(ref: RefObject<HTMLElement>, shape?: 'round' | 'wide', least = 1): Size | null {
  const [size, setSize] = useState<Size | null>(null);
  const drawn = useRef<Size | null>(null);
  useBeforePaint(() => {
    drawn.current = size;
    if (shape) unstretch(ref.current!);
  }, [size]); // eslint-disable-line react-hooks/exhaustive-deps
  useBeforePaint(() => {
    const el = ref.current!;
    const read = (again: boolean): void => {
      const { clientWidth: width, clientHeight: height } = el;
      if (width < least || height < least) return;
      const now = { width, height };
      if (!again && shape && dragging() && drawn.current && !tooFar(drawn.current, now)) { stretchTo(el, drawn.current, now, shape === 'round'); return; }
      setSize((was) => (!again && was?.width === width && was.height === height ? was : now));
    };
    read(false);
    const sizes = new ResizeObserver(() => read(false));
    sizes.observe(el);
    const unwatch = watchPixelRatio(() => read(true));
    const undrag = shape && watchDrag(() => read(true));
    return () => { sizes.disconnect(); unwatch(); undrag?.(); };
  }, [ref, shape, least]);
  return size;
}

function watchPixelRatio(tell: () => void): () => void {
  let media: MediaQueryList | null;
  const moved = (): void => { tell(); follow(); };
  const follow = (): void => {
    media = mediaOf(`(resolution: ${window.devicePixelRatio}dppx)`);
    media?.addEventListener('change', moved, { once: true });
  };
  follow();
  return () => media?.removeEventListener('change', moved);
}

const MINUTE = 60_000;

/** 분이 바뀌면 새 시각을 준다. 그림에 지금 시각이 그려진다. */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const tick = (): void => {
      setNow((was) => (Math.floor(Date.now() / MINUTE) === Math.floor(was / MINUTE) ? was : Date.now()));
      timer = setTimeout(tick, MINUTE - (Date.now() % MINUTE));
    };
    tick();
    return () => clearTimeout(timer);
  }, [running]);
  return now;
}
