/** features/talks/talks-sort.ts — 대화 목록의 정렬. 고른 것을 이 컴퓨터에 기억한다. */
import { create } from 'zustand';
import type { TalkSort } from '@spyglass/types';

export const SORTS: readonly TalkSort[] = ['recent', 'full'];
const KEY = 'spyglass:talks-sort';

function kept(): TalkSort {
  try { return SORTS.find((s) => s === localStorage.getItem(KEY)) ?? 'recent'; } catch { return 'recent'; }
}

export const useTalkSort = create<{ sort: TalkSort }>()(() => ({ sort: kept() }));

export function chooseSort(sort: TalkSort): void {
  useTalkSort.setState({ sort });
  try { localStorage.setItem(KEY, sort); } catch { /* 못 남겨도 지금은 바뀐다 */ }
}
