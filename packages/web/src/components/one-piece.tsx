/**
 * components/one-piece.tsx — 다른 대화로 옮길 때 본문과 패널을 한 덩이로 바꾼다
 *
 * 새것은 보이지 않게 함께 세워 읽게 하고, 그동안 앞의 것을 통째로 둔다. 모두 읽었으면 한 번에 바꾼다.
 * 늦으면 기다리지 않고 바꾼다(본문을 읽어 둔 대화는 더 짧게). 그때는 아직 못 읽은 것이 저마다 자리만 잡고 있다. 그래서 새 제목 밑에 앞 대화의 수가 보이는 때가 없다.
 * 늦은 것을 보는 중에 또 누르면 둘 것이 없으므로 바로 바꾼다.
 *
 * 호출 흐름: TalksScreen · Panels → <OnePiece of={대화}/>, 그 안에서 읽는 것 → useAwaited.
 */
import { createContext, useContext, useRef, type ReactElement, type ReactNode } from 'react';
import { create } from 'zustand';
import { useBeforePaint } from '../hooks/use-before-paint';
import { useScreen } from '../lib/screen-visible';
import { LATE_AFTER_MS } from '../lib/use-late';

/** 지금 보이는 것, 아직 숨어서 읽는 새것, 곧 사라질 앞의 것. */
export type Phase = 'shown' | 'coming' | 'leaving';

/** late: 다 읽지 못한 채 바꾸었고 아직 읽는 중이다. */
interface Turn { shown: string | null; late: boolean }
export const TURN_START: Turn = { shown: null, late: false };
export const useTurn = create<Turn>()(() => TURN_START);

/** 본문이 이미 손에 있을 때 패널을 기다리는 시간. 사람이 「바로」로 느끼는 만큼이다. */
export const READ_WAIT_MS = 100;

const waits = new Map<symbol, { of: string; isBody: boolean }>();
let target: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let short: ReturnType<typeof setTimeout> | undefined;

const isAwaited = (of: string): boolean => [...waits.values()].some((w) => w.of === of);
const isBodyAwaited = (of: string): boolean => [...waits.values()].some((w) => w.of === of && w.isBody);
function calm(): void {
  clearTimeout(timer);
  clearTimeout(short);
  timer = undefined;
}
function turn(): void {
  calm();
  if (target !== null) useTurn.setState({ shown: target, late: isAwaited(target) });
}
/** 같은 그리기에 바뀐 것이 모두 알린 뒤, 화면에 그려지기 전에 본다. */
const look = (): void => queueMicrotask(() => {
  const { shown, late } = useTurn.getState();
  if (target === null || isAwaited(target)) return;
  if (target !== shown || late) turn();
});
function begin(of: string): void {
  if (of === target && of === useTurn.getState().shown) return;
  target = of;
  const { shown, late } = useTurn.getState();
  if (of === shown) { calm(); return; }
  if (shown === null || late) { turn(); return; }
  timer ??= setTimeout(turn, LATE_AFTER_MS);
  clearTimeout(short);
  if (!isBodyAwaited(of)) short = setTimeout(turn, READ_WAIT_MS);
  look();
}

const Of = createContext<string | null>(null);
const PhaseOf = createContext<Phase>('shown');
export const usePhase = (): Phase => useContext(PhaseOf);

/**
 * 이 안에서 읽는 것이 답을 받았나를 알린다. 읽지 못한 것도 답이다.
 * @param isBody 본문인가. 본문을 읽어 둔 대화는 패널을 오래 기다리지 않는다.
 */
export function useAwaited(waiting: boolean, isBody = false): void {
  const of = useContext(Of);
  useBeforePaint(() => {
    if (of === null || !waiting) return undefined;
    const me = Symbol(of);
    waits.set(me, { of, isBody });
    return () => { waits.delete(me); look(); };
  }, [of, waiting, isBody]);
}

/** @param of 무엇의 것인가(대화의 id). 이것이 바뀔 때만 앞의 것을 둔다. */
export function OnePiece({ of, children }: { of: string; children: ReactNode }): ReactElement {
  const shown = useTurn((s) => s.shown);
  const { visit } = useScreen();
  const kept = useRef<{ of: string; visit: number; node: ReactNode } | null>(null);
  const last = kept.current;
  // 다른 화면에 갔다가 다른 대화로 돌아왔으면 전에 보던 것을 비추지 않는다.
  const before = last !== null && last.of !== of && last.of === shown && last.visit === visit ? last : null;
  useBeforePaint(() => begin(of), [of]);
  useBeforePaint(() => { if (!before) kept.current = { of, visit, node: children }; });
  const piece = (id: string, phase: Phase, node: ReactNode): ReactElement => <Of.Provider key={id} value={id}><PhaseOf.Provider value={phase}>{node}</PhaseOf.Provider></Of.Provider>;
  return <>{[...(before ? [piece(before.of, 'leaving', before.node)] : []), piece(of, before ? 'coming' : 'shown', children)]}</>;
}
