/**
 * components/one-piece.tsx — 다른 대화나 다른 시각으로 옮길 때 보던 것을 한 덩이로 바꾼다
 *
 * 새것은 보이지 않게 함께 세워 읽게 하고, 그동안 앞의 것을 통째로 둔다. 모두 읽었으면 한 번에 바꾼다.
 * 늦으면 기다리지 않고 바꾼다(본문을 읽어 둔 대화는 더 짧게). 그때는 아직 못 읽은 것이 저마다 자리만 잡고 있다. 그래서 새 제목 밑에 앞 대화의 수가 보이는 때가 없다.
 * 늦은 것을 보는 중에 또 누르면 둘 것이 없으므로 바로 바꾼다.
 *
 * 호출 흐름: TalksScreen · Panels · TodayScreen → <OnePiece of={대화}/>, 그 안에서 읽는 것 → useAwaited.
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
/** 본문이 이미 손에 있을 때 패널을 기다리는 시간. 사람이 「바로」로 느끼는 만큼이다. */
export const READ_WAIT_MS = 100;

/** 함께 바뀌는 것들의 차례 하나. 화면마다 따로 둔다. */
class Turning {
  readonly use = create<Turn>()(() => TURN_START);
  private readonly waits = new Map<symbol, { of: string; isBody: boolean }>();
  private target: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private short: ReturnType<typeof setTimeout> | undefined;
  private standing = 0;

  private isAwaited(of: string): boolean { return [...this.waits.values()].some((w) => w.of === of); }
  private isBodyAwaited(of: string): boolean { return [...this.waits.values()].some((w) => w.of === of && w.isBody); }
  private calm(): void {
    clearTimeout(this.timer);
    clearTimeout(this.short);
    this.timer = undefined;
  }
  private readonly turn = (): void => {
    this.calm();
    if (this.target !== null) this.use.setState({ shown: this.target, late: this.isAwaited(this.target) });
  };
  /** 같은 그리기에 바뀐 것이 모두 알린 뒤, 화면에 그려지기 전에 본다. */
  private look(): void {
    queueMicrotask(() => {
      const { shown, late } = this.use.getState();
      if (this.target === null || this.isAwaited(this.target)) return;
      if (this.target !== shown || late) this.turn();
    });
  }

  begin(of: string): void {
    const { shown, late } = this.use.getState();
    if (of === this.target && of === shown) return;
    this.target = of;
    if (of === shown) { this.calm(); return; }
    if (shown === null || late) {
      this.calm();
      // 패널은 본문보다 한 걸음 뒤에 알린다. 그때까지 다 읽었다고 하지 않아야 패널이 높이를 지킨다.
      this.use.setState({ shown: of, late: true });
      this.look();
      return;
    }
    this.timer ??= setTimeout(this.turn, LATE_AFTER_MS);
    clearTimeout(this.short);
    if (!this.isBodyAwaited(of)) this.short = setTimeout(this.turn, READ_WAIT_MS);
    this.look();
  }
  wait(of: string, isBody: boolean): () => void {
    const me = Symbol(of);
    this.waits.set(me, { of, isBody });
    return () => { this.waits.delete(me); this.look(); };
  }
  /** 모두 닫혔으면 잊는다. 다음에 여는 것은 둘 앞의 것이 없어 바로 선다. */
  stand(): () => void {
    this.standing += 1;
    return () => {
      this.standing -= 1;
      if (this.standing > 0) return;
      this.calm();
      this.target = null;
      this.use.setState(TURN_START);
    };
  }
}
/** 대화의 본문과 패널. */
const TALK = new Turning();
export const useTurn = TALK.use;
/** 「오늘」의 상세. */
export const TODAY = new Turning();

const Of = createContext<string | null>(null);
const By = createContext(TALK);
const PhaseOf = createContext<Phase>('shown');
export const usePhase = (): Phase => useContext(PhaseOf);

/**
 * 이 안에서 읽는 것이 답을 받았나를 알린다. 읽지 못한 것도 답이다.
 * @param isBody 본문인가. 본문을 읽어 둔 대화는 패널을 오래 기다리지 않는다.
 */
export function useAwaited(waiting: boolean, isBody = false): void {
  const of = useContext(Of);
  const by = useContext(By);
  useBeforePaint(() => (of === null || !waiting ? undefined : by.wait(of, isBody)), [by, of, waiting, isBody]);
}

/**
 * @param of 무엇의 것인가(대화의 id, 상세의 주소). 이것이 바뀔 때만 앞의 것을 둔다.
 * @param by 누구와 함께 바뀌나.
 */
export function OnePiece({ of, by = TALK, children }: { of: string; by?: Turning; children: ReactNode }): ReactElement {
  const shown = by.use((s) => s.shown);
  const { visit } = useScreen();
  const kept = useRef<{ of: string; visit: number; node: ReactNode } | null>(null);
  const last = kept.current;
  // 다른 화면에 갔다가 다른 대화로 돌아왔으면 전에 보던 것을 비추지 않는다.
  const before = last !== null && last.of !== of && last.of === shown && last.visit === visit ? last : null;
  useBeforePaint(() => by.stand(), [by]);
  useBeforePaint(() => by.begin(of), [by, of]);
  useBeforePaint(() => { if (!before) kept.current = { of, visit, node: children }; });
  const piece = (id: string, phase: Phase, node: ReactNode): ReactElement => <Of.Provider key={id} value={id}><PhaseOf.Provider value={phase}>{node}</PhaseOf.Provider></Of.Provider>;
  return <By.Provider value={by}>{[...(before ? [piece(before.of, 'leaving', before.node)] : []), piece(of, before ? 'coming' : 'shown', children)]}</By.Provider>;
}
