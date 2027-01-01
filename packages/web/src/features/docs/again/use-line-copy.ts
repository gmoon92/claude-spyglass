/** features/docs/again/use-line-copy.ts — 넣을 줄이나 부탁할 글을 복사하고, 복사한 것을 적어 둔다. 복사하지 못했으면 적지 않는다. */
import { useCallback } from 'react';
import type { AgainRow } from '@spyglass/types';
import type { AgainActs } from './use-again';

/** 부탁할 글이면 request 를 켠다. 그때는 글을 적지 않고 복사한 것만 적는다. */
export function useLineCopy(row: AgainRow, acts: AgainActs): (text: string, request?: boolean) => void {
  return useCallback((text, request = false) => {
    navigator.clipboard.writeText(text).then(() => acts.copied(row, request ? null : text), () => acts.copyFailed());
  }, [row, acts]);
}
