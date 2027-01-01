/**
 * features/session-detail/use-tab-scroll.ts — 상세 탭을 다녀와도 읽던 자리에서 이어 보게 한다.
 *
 * 탭마다 상자를 새로 만들므로(SessionDetailContainer) 스크롤 자리는 상자와 함께 사라진다. 여기서 탭과 칸마다 자리를 적어 두고,
 * 탭을 다시 열면 그리기 전에 되돌린다. 세션이 바뀌면 적어 둔 것을 버리고 맨 위에서 시작한다.
 * 원본 탭의 대화는 넣지 않는다 — 열 때마다 최신 말로 내려가는 것이 규칙이다(ChatRoom).
 *
 * 호출 흐름: SessionDetailContainer → useTabScroll(세션, 탭) → 상자에 boxProps, <BeforeHide> 에 beforeHide, 요청 표에 places.
 */
import { useCallback, useRef, type RefObject, type UIEvent } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { useScreen, useWhenHidden } from '../../lib/screen-visible';
import { isReading, markRows, settleRows, type ReadSince, type RowMarks } from '../../lib/reading-place';
import { restTurns } from './rest-turns';

/** 상자 안에서 스스로 스크롤하는 칸. 턴 목록은 고른 턴이 보이게 스스로 맞추므로 세션이 바뀔 때 건드리지 않는다. */
const TURN_LIST = '.turn-list';
const FLOW = ['.log-table-wrap', TURN_LIST];
const INNER = ['.session-requests-body', ...FLOW];
const rowsOf = (box: HTMLElement, name: string): Element | null => (name === TURN_LIST ? box : box.querySelector('tbody'));

const noop = (): void => undefined;

interface Places {
  sessionId: string;
  /** 「탭 칸」 → scrollTop. */
  tops: Map<string, number>;
  /** 「탭 칸」 → 그때 보이던 행들. 다른 탭에 있는 동안 위에 행이 더해지면 scrollTop 만으로는 읽던 행이 어긋난다. */
  marks: Map<string, RowMarks>;
  /** 화면이 숨기 직전의 턴 목록 폭(rest-turns). */
  turnsWidth: number;
  /** 요청 표에서 읽던 데까지 그리려면 있어야 하는 마지막 행(SessionRequests). 아직 읽지 않았으면 null. */
  requestsTo: string | null;
  /** 요청 표를 내려 읽기 시작할 때의 맨 위 행 — 다른 탭에 있는 동안 온 요청도 센다. */
  requests: { since: ReadSince | null };
}

export interface TabScroll {
  boxProps: { ref: RefObject<HTMLDivElement>; onScrollCapture: (e: UIEvent<HTMLDivElement>) => void };
  places: Places;
  /** 화면이 숨기 직전에 자리를 다시 적는다 — <BeforeHide run> 에 준다. */
  beforeHide: () => void;
  /** 흐름 탭의 목록과 표를 맨 위로 올린다. */
  flowToTop: () => void;
  /** 흐름 탭을 떠나기 전에 턴 목록에서 보이던 턴. */
  seenTurns: () => readonly string[];
}

/** @param onReadFlow 흐름 탭의 목록이나 표를 내려 읽는 중인가(스크롤할 때마다). 바뀌지 않는 함수여야 한다. */
export function useTabScroll(sessionId: string, tab: string, onReadFlow: (reading: boolean) => void = noop): TabScroll {
  const boxRef = useRef<HTMLDivElement>(null);
  const placesRef = useRef<Places | null>(null);
  if (placesRef.current?.sessionId !== sessionId) placesRef.current = { sessionId, tops: new Map(), marks: new Map(), turnsWidth: 0, requestsTo: null, requests: { since: null } };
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
      if (!el || top === undefined) continue;
      if (el.scrollTop !== top) el.scrollTop = top;
      const list = name && rowsOf(el, name);
      if (list) settleRows(el, list, places.marks.get(`${tab} ${name}`) ?? []);
    }
  }, [sessionId, tab, places]);

  const remember = useCallback((el: HTMLElement, name: string): void => {
    const place = `${tab} ${name}`;
    places.tops.set(place, el.scrollTop);
    const list = name && rowsOf(el, name);
    if (!list) return;
    const mark = (): RowMarks => {
      const marks = markRows(el, list) ?? [];
      places.marks.set(place, marks);
      return marks;
    };
    // 요청 표에서 아직 안 그린 곳까지 한 번에 내려가면 지금은 잴 행이 없다. 행은 이 스크롤에 이어 그려지므로 다음 그리기에서 잰다.
    if (mark().length === 0 && isReading(el.scrollTop)) requestAnimationFrame(() => { if (el.isConnected && visibleRef.current) mark(); });
  }, [places, tab]);

  const { visible } = useScreen();
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  // 마지막 스크롤 뒤에 펼친 행이 있으면 그때 적은 자리는 옛것이다.
  const beforeHide = useCallback(() => {
    const box = boxRef.current;
    if (!box) return;
    for (const name of ['', ...INNER]) {
      const el = name ? box.querySelector<HTMLElement>(name) : box;
      if (el) remember(el, name);
    }
    places.turnsWidth = box.querySelector(TURN_LIST)?.clientWidth ?? 0;
  }, [places, remember]);
  useWhenHidden(() => {
    const turns = boxRef.current?.querySelector<HTMLElement>(TURN_LIST);
    if (turns) restTurns(turns, places.turnsWidth);
  });

  const onScrollCapture = useCallback((e: UIEvent<HTMLDivElement>) => {
    if (!visibleRef.current) return; // 숨은 뒤에 늦게 온 스크롤은 0 을 적는다
    const el = e.target as HTMLElement;
    const name = el === e.currentTarget ? '' : INNER.find((s) => el.matches(s));
    if (name === undefined) return;
    remember(el, name);
    if (tab === 'log') onReadFlow(FLOW.some((s) => isReading(places.tops.get(`log ${s}`) ?? 0)));
  }, [places, tab, remember, onReadFlow]);

  const flowToTop = useCallback(() => {
    for (const name of FLOW) {
      const el = boxRef.current?.querySelector(name);
      if (el) el.scrollTop = 0;
    }
  }, []);

  const seenTurns = useCallback(() => (places.marks.get(`log ${TURN_LIST}`) ?? []).map((m) => m.key), [places]);

  return { boxProps: { ref: boxRef, onScrollCapture }, places, beforeHide, flowToTop, seenTurns };
}
