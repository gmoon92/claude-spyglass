/**
 * components/frame/frame-store.ts — 창의 뼈대와 화면이 함께 보는 값
 *
 * 창 머리에서 고른 기간과 프로젝트, 메뉴나 그림에서 고른 것, 「오늘」이 읽은 하루의 값.
 * 메뉴의 「많이 쓴 대화」, 그림, 큰 값이 어긋나지 않게 하루의 값은 뼈대가 한 번 읽어 여기에 둔다.
 * 사람이 고른 기간과 프로젝트, 접은 메뉴는 이 맥에 남겨 창을 다시 열어도 그대로다.
 */
import { create } from 'zustand';
import type { DayPicture } from '@spyglass/types';
import type { Picked } from '../../themes/types';

export const FRAME_RANGES = ['day', 'week', 'month'] as const;
export type FrameRange = (typeof FRAME_RANGES)[number];

export interface FrameDay {
  /** 고른 기간을 기다리는 동안에는 앞 기간의 값이 남는다. 무엇의 값인지는 value.range 로 안다. */
  value: DayPicture | null;
  /** value 가 어느 프로젝트의 것인가. 고른 프로젝트를 기다리는 동안에는 앞 프로젝트다. */
  project: string | null;
  waiting: boolean;
  /** 못 읽었고 보일 값도 없다. */
  failed: boolean;
  again: () => void;
}

export interface FrameState {
  range: FrameRange;
  /** null 은 모든 프로젝트. 화면을 옮겨도 그대로다. */
  project: string | null;
  /** 「대화」가 지금 보이는 대화. 주소에 대화가 없어도(첫 줄, 찾은 줄) 패널이 안다. */
  talk: string | null;
  /** 눌러서 고른 것. 기간이나 프로젝트를 바꾸면 풀린다. */
  pick: Picked | null;
  /** 메뉴에서 올려 둔 것. 떠나면 풀린다. 그림은 이것을 먼저 밝힌다. */
  over: Picked | null;
  day: FrameDay;
  /** ⌘B 로 메뉴를 접었나. */
  navHidden: boolean;
}

export const FRAME_START: FrameState = {
  range: 'day', project: null, talk: null, pick: null, over: null, navHidden: false,
  day: { value: null, project: null, waiting: true, failed: false, again: () => undefined },
};

export const isRange = (v: unknown): v is FrameRange => FRAME_RANGES.includes(v as FrameRange);

const KEY = 'spyglass:frame';

type Kept = Partial<Pick<FrameState, 'range' | 'project' | 'navHidden'>>;

function kept(): Kept {
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown> | null;
    return {
      ...(isRange(found?.range) && { range: found.range }),
      ...(typeof found?.project === 'string' && { project: found.project }),
      ...(found?.navHidden === true && { navHidden: true }),
    };
  } catch { return {}; }
}

function keep(next: Kept): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...kept(), ...next })); } catch { /* 못 남겨도 지금은 바뀐다 */ }
}

export const useFrameStore = create<FrameState>()(() => ({ ...FRAME_START, ...kept() }));

export const pickOne = (pick: Picked | null): void => useFrameStore.setState({ pick });
export const overOne = (over: Picked | null): void => useFrameStore.setState({ over });

/** 다섯 밖의 모두. 그림은 뒤의 옅은 것을 밝힌다. */
export const REST: Picked = { kind: 'talk', id: 'rest' };
/** 다섯 밖의 대화 목록. */
export const REST_PATH = '/today?rest=1';

/** 앱이 스스로 고른 기간(비웠다 온 날, 지난 날의 주소). 사람이 고른 것이 아니라 남기지 않는다. */
export function showRange(range: FrameRange): void {
  if (range !== useFrameStore.getState().range) useFrameStore.setState({ range, pick: null });
}
export function chooseRange(range: FrameRange): void {
  showRange(range);
  keep({ range });
}
export function chooseProject(project: string | null): void {
  if (project !== useFrameStore.getState().project) useFrameStore.setState({ project, pick: null });
  keep({ project });
}
/** ⌘B */
export function toggleNav(): void {
  const navHidden = !useFrameStore.getState().navHidden;
  useFrameStore.setState({ navHidden });
  keep({ navHidden });
}
