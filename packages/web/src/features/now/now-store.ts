/**
 * features/now/now-store.ts — 「지금」의 마지막 답. 옆 메뉴의 수와 첫 화면이 함께 본다
 *
 * 읽는 것은 AppShell 의 use-now-feed 한 곳이다. 다른 화면에 있어도 메뉴의 수가 맞아야 하기 때문이다.
 */
import { create } from 'zustand';
import type { NowResponse } from '@spyglass/types';
import type { Away } from './now-rows';

/** 목록 대신 한 문장만 보일 까닭. first: 처음 깐 날, ready: 연결은 됐고 첫 기록을 기다림, cut: 기록이 끊김, down: 읽지 못함 */
export type NowBlank = 'first' | 'ready' | 'cut' | 'down';

interface NowState {
  data: NowResponse | null;
  /** 아직 모르면 undefined. 그동안은 아무것도 그리지 않는다 — 그렸다가 바뀌면 깜빡인다. */
  blank: NowBlank | null | undefined;
  /** 서버가 멈췄으면 보이는 값을 읽은 때. 돌고 있으면 null. */
  stopped: number | null;
  /** 그림에 기록이 하나라도 있었다. 첫 화면이 넣는다. */
  seen: boolean;
  away: Away;
  /** 바로 다시 읽는다. use-now-feed 가 넣는다. */
  refresh: () => void;
}

export const useNowStore = create<NowState>(() => ({ data: null, blank: undefined, stopped: null, seen: false, away: {}, refresh: () => undefined }));
