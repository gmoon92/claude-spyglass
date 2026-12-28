/**
 * features/session-detail/use-filled-turns.ts — 흐름 목록의 턴을 보이는 것부터 조금씩 그린다.
 *
 * 왜: 턴 수백 개의 칩을 한 번에 그리면 큰 세션을 열 때 화면이 1초 가까이, 나쁠 때는 4초 멈췄다.
 * 턴 줄(li)은 처음부터 모두 두고 속만 나중에 채운다 — 턴 이동, 읽던 자리(lib/reading-place)는 줄을 찾아 움직이므로 전과 같다.
 * 끝까지 채우는 것은 브라우저 찾기가 모든 턴을 찾아야 하기 때문이다(SessionRequests 와 같은 규칙).
 *
 * 채우는 순서: 맨 위와 고른 턴(첫 그림) → 스크롤해서 보이는 턴 → 나머지를 위에서부터.
 * 호출 흐름: FlowPane → useFilledTurns → TurnList(filled) → TurnRow(later)
 */
import { startTransition, useCallback, useEffect, useMemo, useState, type RefObject } from 'react';
import { useBeforePaint } from '../../hooks/use-before-paint';

interface TurnLike {
  turn_id: string;
  items?: unknown;
  tool_calls?: unknown;
  responses?: unknown;
  [k: string]: unknown;
}

/** 한 번에 그리는 몫(화면 요소 수 어림)과 그 사이에 쉬는 시간(누르기와 스크롤이 끼어들 틈). */
export const FILL_WEIGHT = 700;
export const FILL_GAP_MS = 16;
/** 고른 턴의 앞뒤로 함께 그리는 턴 수. */
const AROUND = 4;

const len = (v: unknown): number => (Array.isArray(v) ? v.length : 0);
const chipsOf = (turn: TurnLike): number => len(turn.items) || len(turn.tool_calls) + len(turn.responses);
/** 턴 하나의 화면 요소 수 어림 — 줄 뼈대와, 칩마다 칩·화살표. */
const weightOf = (turn: TurnLike): number => 8 + chipsOf(turn) * 3;

/** 속을 채우기 전 줄의 높이 어림(px) — 스크롤 막대가 크게 바뀌지 않게 한다. */
export const laterHeight = (turn: TurnLike): number => 46 + (chipsOf(turn) > 0 ? 8 + Math.ceil(chipsOf(turn) / 12) * 24 : 0);

/** from 부터 몫만큼 — 아직 안 그린 턴의 id. 턴 하나가 몫보다 커도 하나는 담는다. */
function nextBatch(turns: readonly TurnLike[], done: (id: string) => boolean, from = 0): string[] {
  const out: string[] = [];
  let weight = 0;
  for (let i = from; i < turns.length; i += 1) {
    const turn = turns[i]!;
    if (done(turn.turn_id)) continue;
    weight += weightOf(turn);
    if (out.length > 0 && weight > FILL_WEIGHT) break;
    out.push(turn.turn_id);
  }
  return out;
}

/** 상자 안에 지금 보이는 턴의 id. */
function visibleTurns(box: HTMLElement): string[] {
  const frame = box.getBoundingClientRect();
  const rows = box.children;
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid]!.getBoundingClientRect().bottom > frame.top) hi = mid;
    else lo = mid + 1;
  }
  const out: string[] = [];
  for (let i = lo; i < rows.length; i += 1) {
    if (rows[i]!.getBoundingClientRect().top >= frame.bottom) break;
    const id = (rows[i] as HTMLElement).dataset.turn;
    if (id) out.push(id);
  }
  return out;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * @param turns 화면에 놓이는 차례(최신이 위)의 턴. 아직 그릴 때가 아니면 빈 배열.
 * @param seen  다른 탭에 다녀오기 전에 보이던 턴 — 돌아오면 그 턴부터 그린다.
 */
export function useFilledTurns(
  boxRef: RefObject<HTMLElement | null>,
  turns: readonly TurnLike[],
  activeTurnId: string | null,
  sessionId: string | null,
  seen?: () => readonly string[],
): { filled: ReadonlySet<string>; onScroll: () => void } {
  const [held, setHeld] = useState<{ sessionId: string | null; ids: ReadonlySet<string> }>(() => ({ sessionId, ids: new Set(seen?.()) }));
  const kept = held.sessionId === sessionId ? held.ids : NONE;
  // 첫 그림에 드는 턴 — 맨 위 몫과 고른 턴 둘레. 새 턴이 와도, 다른 턴을 골라도 그 그림에서 바로 보인다.
  const filled = useMemo(() => {
    const ids = new Set(kept);
    for (const id of nextBatch(turns, () => false)) ids.add(id);
    const at = activeTurnId ? turns.findIndex((turn) => turn.turn_id === activeTurnId) : -1;
    if (at >= 0) for (const turn of turns.slice(Math.max(0, at - AROUND), at + AROUND + 1)) ids.add(turn.turn_id);
    return ids;
  }, [kept, turns, activeTurnId]);

  const add = useCallback((ids: readonly string[]) => setHeld((cur) => {
    const old = cur.sessionId === sessionId ? cur.ids : NONE;
    return cur.sessionId === sessionId && ids.every((id) => old.has(id)) ? cur : { sessionId, ids: new Set([...old, ...ids]) };
  }), [sessionId]);

  const left = useMemo(() => turns.some((turn) => !filled.has(turn.turn_id)), [turns, filled]);
  useEffect(() => {
    if (!left) return undefined;
    // 첫 그림에 든 턴도 적는다 — 새 턴이 와서 맨 위 몫이 밀려도 그린 턴은 그대로 둔다.
    const timer = setTimeout(() => startTransition(() => add([...filled, ...nextBatch(turns, (id) => filled.has(id))])), FILL_GAP_MS);
    return () => clearTimeout(timer);
  }, [left, turns, filled, add]);

  const fillVisible = useCallback(() => {
    const box = boxRef.current;
    if (box && left) add(visibleTurns(box));
  }, [boxRef, left, add]);
  // 고른 턴으로 목록이 옮겨 간 뒤(useKeepActiveTurnVisible) 그 자리에 보이는 턴을 그리기 전에 채운다.
  useBeforePaint(fillVisible, [activeTurnId, sessionId]);
  return { filled, onScroll: fillVisible };
}
