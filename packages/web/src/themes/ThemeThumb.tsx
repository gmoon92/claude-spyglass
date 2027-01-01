/** themes/ThemeThumb.tsx — 테마 하나의 작은 그림. 고른 테마와 상관없이 제 색으로 한 번 그리고 움직이지 않는다. 못 읽거나 못 그리면 빈 칸이고, 이름은 부르는 쪽이 적는다. */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useBeforePaint } from '../hooks/use-before-paint';
import { readTheme, useTheme } from './theme-store';
import { THUMB_DAY, THUMB_TEXT } from './thumb-day';
import type { PictureHandle, PictureOptions, ThemePictures, ThemeValues } from './types';

/** 이 크기에서는 글자가 읽히지 않아 하나도 앉히지 않는다. */
const noLabels: PictureOptions['seat'] = (_area, _held, labels) => labels.map(() => null);

export function ThemeThumb({ name }: { name: string }): ReactElement {
  const { dark } = useTheme();
  const stage = useRef<HTMLElement>(null);
  const handle = useRef<PictureHandle<ThemeValues['day']> | null>(null);
  const [pictures, setPictures] = useState<ThemePictures | null>(null);
  useEffect(() => {
    let gone = false;
    readTheme(name).then((read) => { if (!gone) setPictures(read); }, (error) => console.error(`테마를 읽지 못했다: ${name}`, error));
    return () => { gone = true; };
  }, [name]);

  useBeforePaint(() => {
    const el = stage.current;
    if (!pictures || !el) return undefined;
    const clear = (): void => { const was = handle.current; handle.current = null; try { was?.destroy(); } finally { el.replaceChildren(); } };
    const draw = (): void => {
      const size = { width: el.offsetWidth, height: el.offsetHeight };
      if (size.width === 0 || size.height === 0) return;
      try {
        if (handle.current) handle.current.set(size);
        else handle.current = pictures.day(el, THUMB_DAY, { ...size, dark, pick: null, motion: false, pace: 'still', seat: noLabels, text: THUMB_TEXT });
      } catch (error) { console.error(`작은 그림을 그리지 못했다: ${name}`, error); clear(); }
    };
    draw();
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw);
    sizes?.observe(el);
    return () => { sizes?.disconnect(); clear(); };
  }, [pictures, dark, name]);

  return <span className="theme-thumb" aria-hidden="true" data-theme={name} data-mode={dark ? 'dark' : 'light'}><i ref={stage} /></span>;
}
