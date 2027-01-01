/**
 * components/panels/follow/use-follow.ts — 일하는 대화를 열어 두면 새 차례로 데려간다(K16)
 *
 * 읽는 중이면 밀지 않는다. 그때는 새로 온 차례의 수만 주고, 누르면 간다. 패널을 꺼 두었을 때도 같다.
 * 대화 전체를 보이는 중이면 새 차례가 이미 화면에 있다. 위로 올려 읽는 동안에만 수를 준다.
 * 대화 장면이 차례의 목록과 읽는 중인지를 주고, 어디를 보일지는 장면이 정한다.
 *
 * 호출 흐름: 대화 장면 → useFollow → NewTurns(「새 요청 n개」).
 */
import { useEffect, useRef, useState } from 'react';
import { onPanels, togglePanel, usePanelsStore } from '../panels-store';
import { FOLLOW_ID } from './id';

const isOn = (): boolean => onPanels(usePanelsStore.getState(), 'talk').some((p) => p.id === FOLLOW_ID);

/** 따라가기를 켠다. 일하는 대화를 여는 줄(「Mac 사용 현황」)이 부른다. */
export function turnOnFollow(): void {
  if (!isOn()) togglePanel('talk', FOLLOW_ID);
}

/** seen 뒤에 온 차례의 수. 본 차례가 목록에 없으면 셀 수 없어 0 이다. */
export function newSince(turns: readonly string[], seen: string | null): number {
  const at = seen === null ? -1 : turns.lastIndexOf(seen);
  return at < 0 ? 0 : turns.length - 1 - at;
}

export interface FollowInput {
  talkId: string | null;
  /** 차례의 id, 앞선 것부터. 아직 읽지 못했으면 비어 있다. */
  turns: readonly string[];
  /** 마지막 차례가 아닌 곳을 보거나 위로 올려 읽는 중. */
  reading: boolean;
  /** 차례를 고르지 않고 대화 전체를 보이는 중. */
  whole?: boolean;
  /** 마지막 차례를 보인다. */
  show: (turnId: string) => void;
}

/** @returns fresh 보지 않은 새 차례의 수. latest 는 마지막 차례로 간다. */
export function useFollow({ talkId, turns, reading, whole = false, show }: FollowInput): { fresh: number; latest: () => void } {
  const on = usePanelsStore((s) => onPanels(s, 'talk').some((p) => p.id === FOLLOW_ID));
  const last = turns.length > 0 ? turns[turns.length - 1] : null;
  /** 대화마다 어디까지 보았나. 대화를 바꾸면 그때의 마지막부터 센다. */
  const [seen, setSeen] = useState<{ talkId: string | null; turn: string | null }>({ talkId, turn: last });
  const showNow = useRef(show);
  showNow.current = show;

  const isSame = seen.talkId === talkId && seen.turn !== null;
  useEffect(() => {
    if (last === null || (isSame && seen.turn === last)) return;
    if (isSame && reading) return;
    if (isSame && !on && !whole) return;
    setSeen({ talkId, turn: last });
    // 처음 연 대화는 데려가지 않는다. 주소가 고른 차례를 그대로 보인다.
    if (isSame && on) showNow.current(last);
  }, [talkId, last, isSame, seen.turn, reading, whole, on]);

  const latest = (): void => {
    if (last === null) return;
    setSeen({ talkId, turn: last });
    show(last);
  };
  return { fresh: isSame && (reading || !whole) ? newSince(turns, seen.turn) : 0, latest };
}
