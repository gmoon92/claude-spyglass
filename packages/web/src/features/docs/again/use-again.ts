/**
 * features/docs/again/use-again.ts — 「또」의 목록을 읽고, 복사·금·빼기를 보낸 뒤 다시 읽는다
 *
 * 금은 서버가 문서를 보고 긋는다. 바뀌면 실시간 연결의 again_update 로 오고(sse-store againMoves), 그때 다시 읽는다.
 * 창이 앞으로 오면 지금 봐 달라고 한다 — 문서에 붙이고 바로 돌아온 사람이 기다리지 않게.
 */
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgainOne, AgainResponse, AgainRow } from '@spyglass/types';
import { useLiveRead, type LiveRead } from '../../../lib/use-live-read';
import { useScreen } from '../../../lib/screen-visible';
import { useSSEStore } from '../../../stores/sse-store';
import { dropAgain, keepAgain, lookNow, noteCopied, notDoc, putDoor, undoDoor } from './again-api';


export interface AgainFeed extends LiveRead<AgainResponse> {
  /** 첫 화면의 줄. 멎은 것은 뺀다. */
  live: AgainRow[];
  stopped: AgainRow[];
}

const inList = (value: AgainResponse | null): Pick<AgainFeed, 'live' | 'stopped'> => ({
  live: value?.rows.filter((r) => !r.stopped) ?? [], stopped: value?.rows.filter((r) => r.stopped) ?? [],
});

export function useAgain(): AgainFeed {
  const { visible } = useScreen();
  const read = useLiveRead<AgainResponse>('/api/again', true, useSSEStore((s) => s.againMoves));
  useEffect(() => {
    if (!visible) return undefined;
    const look = (): void => { void lookNow(); };
    look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [visible]);
  return { ...read, ...useMemo(() => inList(read.value), [read.value]) };
}

/** 원본을 읽으므로 새 기록이 올 때마다 다시 읽지 않는다. */
export const useAgainOne = (id: string): LiveRead<AgainOne> =>
  useLiveRead<AgainOne>(`/api/again/one?${new URLSearchParams({ id })}`, undefined, useSSEStore((s) => s.againMoves));

export interface AgainActs {
  /** 넣을 줄이면 그 줄, 부탁할 글이면 null 을 적어 둔다. */
  copied: (row: AgainRow, line: string | null) => void;
  copyFailed: () => void;
  door: (row: AgainRow, doc: string, day: string) => void;
  undoDoor: (row: AgainRow) => void;
  notDoc: (row: AgainRow, doc: string) => void;
  drop: (row: AgainRow) => void;
  keep: (row: AgainRow) => void;
}

/** 쓴 뒤에는 다시 읽게 한다. 못 썼으면 그렇다고 알린다. */
export function useAgainActs(notify: (text: string, undo?: () => void) => void): AgainActs {
  const { t } = useTranslation();
  return useMemo(() => {
    const moved = useSSEStore.getState().markAgainMoved;
    const act = (done: Promise<boolean>, then?: () => void): void => {
      void done.then((ok) => { if (!ok) notify(t('ui:again.failed')); else then?.(); moved(); });
    };
    const keep = (row: AgainRow): void => act(keepAgain(row));
    return {
      copied: (row, line) => act(noteCopied(row.id, line)),
      copyFailed: () => notify(t('ui:now.copy-failed')),
      door: (row, doc, day) => act(putDoor(row.id, doc, day)),
      undoDoor: (row) => act(undoDoor(row.id)),
      notDoc: (row, doc) => act(notDoc(row.id, doc)),
      drop: (row) => act(dropAgain(row), () => notify(t('ui:again.away-done'), () => keep(row))),
      keep,
    };
  }, [notify, t]);
}
