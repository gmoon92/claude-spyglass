/**
 * features/session-detail/use-tab-scroll.ts — 상세 탭을 다녀와도 읽던 자리에서 이어 보게 한다.
 *
 * 탭마다 상자를 새로 만들므로(SessionDetailContainer) 스크롤 자리는 상자와 함께 사라진다. 여기서 탭과 칸마다 자리를 적어 두고,
 * 탭을 다시 열면 그리기 전에 되돌린다. 세션이 바뀌면 적어 둔 것을 버리고 맨 위에서 시작한다.
 * 원본 탭의 대화는 넣지 않는다 — 열 때마다 최신 말로 내려가는 것이 규칙이다(ChatRoom).
 *
 * 호출 흐름: SessionDetailContainer → useTabScroll(세션, 탭) → 상자에 boxProps, 요청 표에 requestRows.
 */
import { useCallback, useRef, type RefObject, type UIEvent } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';

/** 상자 안에서 스스로 스크롤하는 칸. 턴 목록은 고른 턴이 보이게 스스로 맞추므로 세션이 바뀔 때 건드리지 않는다. */
const TURN_LIST = '.turn-list';
const INNER = ['.session-requests-body', '.log-table-wrap', TURN_LIST];

interface Places {
  sessionId: string;
  /** 「탭 칸」 → scrollTop. */
  tops: Map<string, number>;
  /** 요청 표에서 읽던 자리까지의 행 수. */
  requestRows: number;
}

export interface TabScroll {
  boxProps: { ref: RefObject<HTMLDivElement>; onScrollCapture: (e: UIEvent<HTMLDivElement>) => void };
  places: Places;
}

export function useTabScroll(sessionId: string, tab: string): TabScroll {
  const boxRef = useRef<HTMLDivElement>(null);
  const placesRef = useRef<Places | null>(null);
  if (placesRef.current?.sessionId !== sessionId) placesRef.current = { sessionId, tops: new Map(), requestRows: 0 };
  const places = placesRef.current;
  const shownRef = useRef(sessionId);

  useBeforePaint(() => {
    const box = boxRef.current;
    const moved = shownRef.current !== sessionId;
    shownRef.current = sessionId;
    if (!box) return;
    for (const name of ['', ...INNER]) {
      const el = name ? box.querySelector<HTMLElement>(name) : box;
      const top = places.tops.get(`${tab} ${name}`) ?? (moved && name !== TURN_LIST ? 0 : undefined);
      if (el && top !== undefined && el.scrollTop !== top) el.scrollTop = top;
    }
  }, [sessionId, tab, places]);

  const onScrollCapture = useCallback((e: UIEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    const name = el === e.currentTarget ? '' : INNER.find((s) => el.matches(s));
    if (name !== undefined) places.tops.set(`${tab} ${name}`, el.scrollTop);
  }, [places, tab]);

  return { boxProps: { ref: boxRef, onScrollCapture }, places };
}
