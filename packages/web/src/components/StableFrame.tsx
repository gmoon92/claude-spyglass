/**
 * components/StableFrame.tsx — 값이 오기 전후로 바깥 틀의 크기를 지킨다
 *
 * 행 수를 모르는 칸은 스켈레톤과 실제의 높이가 달라, 값이 오는 순간 아래 칸이 밀리거나 당겨졌다.
 *  - 지난번 높이를 알면 그 높이로 자리를 잡는다(localStorage — 새로고침 뒤에도 안다).
 *  - 모르면 guess 만큼, guess 도 없으면 화면 높이만큼 잡고 뒤따르는 형제를 값이 올 때까지 그리지 않는다
 *    (어디에 놓일지 모르는 칸을 먼저 그리면 반드시 움직인다). 답이 HOLD_MAX_MS 를 넘기면 그냥 그린다.
 *  - 값이 와도 기다리던 틀보다 줄이지 않는다. 화면을 나갔다 오거나 조건이 바뀌면 실제 높이로 돌아간다.
 *
 * CSS: assets/css/skeleton.css .stable-frame.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { useScreen } from '../lib/screen-visible';

const STORE_KEY = 'spyglass:frame-heights';
const MAX_FRAMES = 60;
export const HOLD_MAX_MS = 8_000;

function readAll(): Record<string, number> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function readFrameHeight(id: string): number | null {
  const v = readAll()[id];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function saveFrameHeight(id: string, px: number): void {
  const all = readAll();
  if (all[id] === px) return;
  delete all[id]; // 다시 넣어 가장 최근으로 옮긴다
  all[id] = px;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-MAX_FRAMES))));
  } catch {
    /* 저장할 수 없으면 다음에도 처음처럼 잡는다 */
  }
}

export interface StableFrameProps {
  /** 무엇의 틀인가 — 기간·프로젝트처럼 높이가 달라지는 조건을 함께 넣는다. */
  id: string;
  /** 아직 값이 없어 스켈레톤을 그리는 중. */
  pending: boolean;
  /** 지난번 높이를 모를 때 잡을 높이(px). */
  guess?: number;
  /** 이 높이를 다음에 쓸 것으로 기억하나(기본 그렇다). 읽지 못한 칸처럼 잠깐의 모습이면 끈다. */
  remember?: boolean;
  children: ReactNode;
}

export function StableFrame({ id, pending, guess, remember = true, children }: StableFrameProps): ReactElement {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const shownOnce = useRef(false);
  const { visit } = useScreen();
  const waitedAt = useRef<number | null>(null);
  const [frame, setFrame] = useState<{ id: string; pending: boolean; visit: number; px: number | null }>(() => ({
    id,
    pending,
    visit,
    px: pending ? readFrameHeight(id) : null,
  }));
  const [tooLong, setTooLong] = useState(false);

  let now = frame;
  if (frame.id !== id || frame.pending !== pending || frame.visit !== visit) {
    let px: number | null;
    // 숨겨 두었던 화면이 다시 보인 것(visit)도 나갔다 온 것이다. 그때는 ref 가 비어 있어, 아직 기다리는 중이면 잡아 둔 높이를 잇는다.
    if (pending && frame.pending && frame.id === id) px = readFrameHeight(id) ?? frame.px;
    else if (pending) px = readFrameHeight(id) ?? (shownOnce.current ? outer.current?.offsetHeight ?? null : null);
    else px = frame.id === id && frame.visit === visit ? frame.px ?? waitedAt.current : null;
    now = { id, pending, visit, px };
    setFrame(now);
  }
  const unknown = pending && now.px === null && guess === undefined;

  useLayoutEffect(() => {
    if (pending) {
      waitedAt.current = guess === undefined ? null : outer.current?.offsetHeight ?? null;
      return undefined;
    }
    shownOnce.current = true;
    waitedAt.current = null;
    const el = inner.current;
    if (!el || !remember) return undefined;
    // 가려진 동안(다른 탭·앞 칸을 기다리는 중)의 0 은 높이가 아니다.
    const save = (): void => { if (el.getClientRects().length > 0) saveFrameHeight(id, el.offsetHeight); };
    save();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(save);
    ro.observe(el);
    return () => ro.disconnect();
  }, [id, pending, guess, remember]);

  useEffect(() => {
    setTooLong(false);
    if (!unknown) return undefined;
    const timer = setTimeout(() => setTooLong(true), HOLD_MAX_MS);
    return () => clearTimeout(timer);
  }, [unknown, id]);

  let style: CSSProperties | undefined;
  if (pending) style = now.px !== null ? { height: now.px, overflow: 'hidden' } : { minHeight: guess ?? '100vh' };
  else if (now.px !== null) style = { minHeight: now.px };

  return (
    <div className="stable-frame" ref={outer} style={style} data-frame={id} {...(unknown && !tooLong ? { 'data-hold': '' } : {})}>
      <div className="stable-frame-body" ref={inner}>{children}</div>
    </div>
  );
}
