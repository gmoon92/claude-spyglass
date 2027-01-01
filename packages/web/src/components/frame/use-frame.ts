/**
 * components/frame/use-frame.ts — 화면이 뼈대에서 받는 것과 뼈대에 알리는 것
 *
 *   const { range, project, day, pick, inset } = useFrame('today', !opened);   // 둘째 값: 그림을 창 끝까지 깔았나
 *   <Picture kind="day" data={day.value} pick={pick} inset={{ ...inset, top: inset.top + 글의 높이, bottom: 카드의 높이 }} … />
 */
import { useMemo } from 'react';
import type { Inset } from '../../themes/types';
import { useNarrow, usePanelsBeside } from '../panels/panels-store';
import type { PanelScene } from '../panels/types';
import { useFrameStore, type FrameState } from './frame-store';

/** base.css 의 --bar-h, --nav-w, --nav-slim, --panel-w, --space-3, --space-4 와 같다(시험이 견준다). */
export const PLACE = { bar: 52, nav: 200, navSlim: 84, panel: 280, gap: 12, edge: 16 } as const;

export interface Frame extends Pick<FrameState, 'range' | 'project' | 'day' | 'pick'> {
  /**
   * 메뉴, 창 머리, 패널이 덮은 너비(px). 그림은 창 끝까지 깔고, 값과 글은 이 안쪽에 둔다.
   * 그림을 깔지 않은 화면에서는 본문이 이미 비켜 있으므로 모두 0 이다.
   */
  inset: Inset;
}

/** 메뉴가 기호와 작은 이름만 남나. 세 장면이 함께 좁아진다. */
export const useSlim = useNarrow;

/** spread: 그림이 창 전체에 깔렸나. 창은 주소로 같은 것을 안다(AppShell). 그린 뒤에 켜면 그림이 좁은 칸의 크기로 한 번 더 그려진다. */
export function useFrame(scene: PanelScene, spread: boolean): Frame {
  const { range, project, pick, over, day, navHidden } = useFrameStore();
  const slim = useSlim();
  const beside = usePanelsBeside(scene);
  const inset = useMemo<Inset>(() => (spread
    ? { top: PLACE.bar, left: (navHidden ? 0 : slim ? PLACE.navSlim : PLACE.nav) + PLACE.edge, right: beside ? PLACE.panel + PLACE.gap * 2 : PLACE.gap, bottom: PLACE.gap }
    : { top: 0, left: 0, right: 0, bottom: 0 }), [spread, navHidden, slim, beside]);
  return { range, project, pick: over ?? pick, day, inset };
}
