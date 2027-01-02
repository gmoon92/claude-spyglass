/**
 * components/preloadable.tsx — 미리 받아 두면 대기 자리를 거치지 않는 지연 화면.
 *
 * React.lazy 는 조각을 이미 받아 두었어도 처음 그릴 때 한 번 기다려 Suspense 대기 자리를 보인다.
 * 여기서는 받아 둔 화면이 있으면 그것을 바로 그리고, 없을 때만 lazy 로 기다린다.
 * 기다리는 모습을 스스로 그리는 화면은 came 이 참일 때 그린다(「다듬기」).
 */
import { createElement, lazy, useState, type ComponentType, type ReactElement } from 'react';
import { getCode } from '../lib/late-code';

export type Preloadable<P extends object = object> = ((props: P) => ReactElement) & { preload: () => Promise<void>; came: () => boolean };

export function preloadable<P extends object = object>(load: () => Promise<ComponentType<P>>): Preloadable<P> {
  let loaded: ComponentType<P> | null = null;
  const get = (): Promise<ComponentType<P>> => getCode(load).then((c) => (loaded = c));
  const Lazy = lazy(() => get().then((c) => ({ default: c }))) as unknown as ComponentType<P>;

  function Screen(props: P): ReactElement {
    // 마운트할 때 한 번만 고른다 — 보는 도중에 바뀌면 화면이 다시 마운트된다.
    const [Picked] = useState<ComponentType<P>>(() => loaded ?? Lazy);
    return createElement(Picked, props);
  }
  return Object.assign(Screen, { preload: () => get().then(() => undefined), came: () => loaded !== null });
}
