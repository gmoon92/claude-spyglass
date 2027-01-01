/**
 * components/panels/stand-store.ts — 「오늘」을 처음 열 때 오른쪽 패널과 아래의 줄을 한꺼번에 세운다
 *
 * 답에 따라 높이가 달라지는 것을 오는 대로 세우면 먼저 선 것이 밀린다. 그래서 크기를 정하는 답이 다 올 때까지 자리에만 두고 보이지 않게 한다.
 * 창을 열고 한 번뿐이다. 선 뒤에 달라지는 것은 그대로 바뀐다. 언제 세우는지는 features/today/use-stand.ts 가 정한다.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { useBeforePaint } from '../../hooks/use-before-paint';

/** 답 하나가 늦어도 이만큼 지나면 있는 것만 세운다. */
export const LONGEST_MS = 5_000;

/** 답에 따라 높이가 달라지는, 처음부터 켜 둔 두 패널. 이름은 app/today-route.ts 의 TODAY_PANELS 와 같다(시험이 견준다). */
export const WAITED = { computer: 'run', limit: 'limit' } as const;

interface Stand {
  /** 크기를 아는 패널. */
  sized: Record<string, boolean>;
  up: boolean;
}

export const STAND_START: Stand = { sized: {}, up: false };
export const useStandStore = create<Stand>()(() => STAND_START);

/** 패널이 제 크기를 정하는 답을 받았나를 알린다. 읽지 못한 것도 답이다. */
export function useSized(id: string, sized: boolean): void {
  useBeforePaint(() => {
    if (!useStandStore.getState().up) useStandStore.setState((s) => ({ sized: { ...s.sized, [id]: sized } }));
  }, [id, sized]);
}

/** 아직 기다리는 중인가. 오래 기다리면 그만둔다. */
export function useStandWait(on: boolean): boolean {
  const waiting = useStandStore((s) => !s.up) && on;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => useStandStore.setState({ up: true }), LONGEST_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  return waiting;
}
