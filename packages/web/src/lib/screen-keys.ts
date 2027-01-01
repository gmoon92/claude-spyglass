/**
 * lib/screen-keys.ts — 보이는 화면이 키를 받는 자리
 *
 * 화면은 무엇을 할지만 적고, 키를 듣는 것은 app/use-keyboard-shortcuts 한 곳이다.
 * 한 번에 한 화면만 보이므로 마지막에 적은 것이 받는다. 숨은 화면은 받지 않는다.
 *
 * 호출 흐름: 화면 → useScreenKeys({...}) · use-keyboard-shortcuts → screenKeys().
 */
import { useRef } from 'react';
import { useScreenEffect } from './screen-visible';

export interface ScreenKeys {
  /** ↑ 는 -1, ↓ 는 1. */
  move?: (step: 1 | -1) => void;
  /** Enter — 으뜸 단추. */
  primary?: () => void;
  /** Space — 「자세히」. */
  more?: () => void;
  /** ⌫ — 고른 줄을 치운다. */
  remove?: () => void;
  /** Esc — 접을 것이 있어 접었으면 true. */
  back?: () => boolean;
}

let active: { current: ScreenKeys } | null = null;

export const screenKeys = (): ScreenKeys | null => active?.current ?? null;

export function useScreenKeys(keys: ScreenKeys): void {
  const latest = useRef(keys);
  latest.current = keys;
  useScreenEffect(() => {
    active = latest;
    return () => { if (active === latest) active = null; };
  }, []);
}
