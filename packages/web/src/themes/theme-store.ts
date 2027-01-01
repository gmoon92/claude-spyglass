/**
 * themes/theme-store.ts — 고른 테마. 이 맥에 남기고, 메뉴 막대의 작은 창도 같은 것을 읽는다.
 *
 * 값과 그림을 다 읽은 뒤에 한 번에 바꾼다. 그동안은 앞의 테마가 그대로 보인다.
 * 테마와 밝기가 바뀌면 창 전체가 한 번에 물든다. 칸마다 따로 물들면 바탕과 글의 밝기가 엇갈려 잠깐 안 읽힌다.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { create } from 'zustand';
import { getCode, wasMissed } from '../lib/late-code';
import { reconnect } from '../lib/reconnect';
import { folders } from './folders';
import type { ThemePictures } from './types';
import './base.css';

const KEY = 'spyglass:theme';
/** 처음 켰을 때. 이 폴더가 없으면 있는 것 가운데 첫째. */
const FIRST = 'landscape';

interface ThemeState {
  chosen: string | null;
  /** 지금 보이는 것. 처음 읽는 동안은 null. */
  shown: { name: string; pictures: ThemePictures } | null;
  /** 보일 그림이 하나도 없는데 못 읽었다. */
  unread: boolean;
}

const nameOf = (path: string): string => path.split('/').at(-2)!;

export const themeNames = (): string[] => Object.keys(folders.pictures).map(nameOf).sort();

const fileOf = (files: typeof folders.pictures, name: string) => Object.entries(files).find(([path]) => nameOf(path) === name)?.[1];

function saved(): string | null {
  const names = themeNames();
  let name: string | null = null;
  try { name = localStorage.getItem(KEY); } catch { /* 못 읽으면 처음 것 */ }
  return [name, FIRST].find((n): n is string => n !== null && names.includes(n)) ?? names[0] ?? null;
}

export const useThemeStore = create<ThemeState>()(() => ({ chosen: null, shown: null, unread: false }));

const matches = (query: string): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;

/** 가려진 창과 「동작 줄이기」에서는 바로 바뀐다. */
function tint(change: () => void): void {
  if (!document.startViewTransition || document.visibilityState !== 'visible' || matches('(prefers-reduced-motion: reduce)')) { change(); return; }
  // 물드는 사이에 또 바꾸면 앞의 것은 그만두고, 그때 ready 가 거절된다.
  document.startViewTransition(() => flushSync(change)).ready.catch(() => undefined);
}

/** 테마 하나의 값과 그림을 읽는다. 고르기 전의 작은 그림(ThemeThumb)도 이것으로 읽는다. */
export async function readTheme(name: string): Promise<ThemePictures> {
  await Promise.all([folders.pictures, folders.tokens].map((files) => { const load = fileOf(files, name); return load && getCode(load); }));
  const pictures = window.SpyTheme?.[name];
  if (!pictures) throw new Error('pictures.js 가 window.SpyTheme 에 자기를 올리지 않았다');
  return pictures;
}

/** 코드를 못 받아 못 보였으면 참. */
async function show(name: string): Promise<boolean> {
  useThemeStore.setState({ chosen: name });
  if (useThemeStore.getState().shown?.name === name) return false;
  try {
    const pictures = await readTheme(name);
    // 읽는 사이에 다른 것을 골랐으면 버린다.
    if (useThemeStore.getState().chosen !== name) return false;
    const change = (): void => useThemeStore.setState({ shown: { name, pictures }, unread: false });
    // 처음 것은 물들일 앞의 것이 없다.
    if (useThemeStore.getState().shown) tint(change); else change();
    return false;
  } catch (error) {
    console.error(`테마를 읽지 못했다: ${name}`, error);
    useThemeStore.setState((s) => ({ unread: s.shown === null }));
    return wasMissed(error);
  }
}

export function chooseTheme(name: string): void {
  if (!themeNames().includes(name)) return;
  try { localStorage.setItem(KEY, name); } catch { /* 못 남겨도 지금은 바뀐다 */ }
  // 눌렀는데 말없이 앞의 테마로 두지 않는다. 고른 것은 남겨 두었으니 새로 읽으면 그 테마로 선다.
  void show(name).then((missed) => (missed ? reconnect() : undefined));
}

/** 목록에서 지금 것의 다음. 그림을 못 그린 테마에서 벗어날 때 쓴다. */
export function chooseNextTheme(): void {
  const names = themeNames();
  chooseTheme(names[(names.indexOf(useThemeStore.getState().chosen ?? '') + 1) % names.length]);
}

// 다른 창에서 고른 것을 따라간다.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    const name = e.key === KEY && useThemeStore.getState().chosen !== null ? saved() : null;
    if (name) void show(name);
  });
}

const DARK = '(prefers-color-scheme: dark)';
/** 밝기를 읽는 칸들. 한 번에 알려야 한 번에 물든다. */
const readers = new Set<() => void>();
const tellAll = (): void => tint(() => readers.forEach((tell) => tell()));
let media: MediaQueryList | null = null;
function followDark(tell: () => void): () => void {
  if (readers.size === 0) {
    media = typeof window.matchMedia === 'function' ? window.matchMedia(DARK) : null;
    media?.addEventListener('change', tellAll);
  }
  readers.add(tell);
  return () => {
    readers.delete(tell);
    if (readers.size === 0) media?.removeEventListener('change', tellAll);
  };
}

export interface Theme {
  name: string | null;
  pictures: ThemePictures | null;
  unread: boolean;
  dark: boolean;
  /** 이것을 단 요소의 안에서만 새 값(base.css, tokens.css)이 산다. 옛 화면의 같은 이름과 섞이지 않는다. 테마를 읽기 전이나 못 읽었으면 '' 이고 base.css 가 색을 준다. */
  attributes: { 'data-theme': string; 'data-mode': 'dark' | 'light' };
}

export function useTheme(): Theme {
  const shown = useThemeStore((s) => s.shown);
  const unread = useThemeStore((s) => s.unread);
  const dark = useSyncExternalStore(followDark, () => matches(DARK), () => false);
  useEffect(() => {
    const name = useThemeStore.getState().chosen === null ? saved() : null;
    if (name) void show(name);
  }, []);
  return useMemo(() => ({
    name: shown?.name ?? null,
    pictures: shown?.pictures ?? null,
    unread,
    dark,
    attributes: { 'data-theme': shown?.name ?? '', 'data-mode': dark ? 'dark' as const : 'light' as const },
  }), [shown, unread, dark]);
}
