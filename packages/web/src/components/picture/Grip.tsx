/**
 * components/picture/Grip.tsx — 되감는 손잡이. 「지금」 글자가 선 곳이나 시계의 해에 놓이고, 자리는 테마가 알려 준다
 *
 * 손잡이를 끌거나 손잡이와 같은 높이의 시각 줄을 누르면 그 시각으로 간다. 방향키는 한 시간씩, Home 은 가장 앞, End 와 Esc 는 지금이다.
 * 무엇을 자르고 어떻게 돌아오는지는 부르는 쪽(components/frame/rewind.ts)이 정한다.
 */
import { forwardRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { clockName } from './words';

export interface Rewind {
  /** 되감은 시각. null 이면 지금이다. */
  until: number | null;
  /** 그때까지 쓴 양. 그림 안에 수를 적는 테마가 쓴다. */
  used: number | null;
  /** 잡으려 한다. 값을 미리 받을 때다. */
  ready: () => void;
  to: (at: number) => void;
  step: (way: 1 | -1) => void;
  first: () => void;
  back: () => void;
  /** 이 테마와 이 크기에서 되감을 수 있나. */
  can: (on: boolean) => void;
}

/** 시각 줄에서 손잡이와 위아래로 이만큼 안이면 줄을 잡은 것이다. */
export const LINE_PX = 14;
/** 그림에 초당 30번까지만 보낸다. */
const EVERY_MS = 32;
/** 시계에서 지금과 하루 전은 붙어 있다. 한 번에 이만큼 뛰면 넘어간 것이라 따르지 않는다. */
const JUMP_MS = 14 * 3_600_000;
const STEPS: Record<string, 1 | -1> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };

/** 놓을 때까지 따라간다. */
export function followPointer({ from, timeAt, to, moved, end }: { from: number; timeAt: (e: PointerEvent) => number | null | undefined; to: (at: number) => void; moved: () => void; end: () => void }): void {
  let [last, sent, wait] = [from, -Infinity, 0];
  const send = (t: number): void => {
    wait = 0;
    if (t - sent < EVERY_MS) { wait = requestAnimationFrame(send); return; }
    sent = t;
    to(last);
  };
  const move = (e: PointerEvent): void => {
    const at = timeAt(e);
    if (at === null || at === undefined || Math.abs(at - last) > JUMP_MS) return;
    last = at;
    moved();
    if (!wait) wait = requestAnimationFrame(send);
  };
  const up = (): void => {
    for (const kind of ['pointerup', 'pointercancel']) window.removeEventListener(kind, up);
    window.removeEventListener('pointermove', move);
    if (wait) { cancelAnimationFrame(wait); to(last); }
    end();
  };
  window.addEventListener('pointermove', move);
  for (const kind of ['pointerup', 'pointercancel']) window.addEventListener(kind, up);
}

export const Grip = forwardRef<HTMLButtonElement, { rewind: Rewind; now: number; held: boolean }>(function Grip({ rewind, now, held }, ref) {
  const { t } = useTranslation();
  const { until, ready, step, first, back } = rewind;
  const said = until === null ? t('ui:picture.now') : clockName(until);
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (STEPS[e.key]) step(STEPS[e.key]);
    else if (e.key === 'Home') first();
    else if (until !== null && (e.key === 'End' || e.key === 'Escape')) back();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <button
      ref={ref} type="button" role="slider" className={`picture-grip${until === null ? '' : ' past'}${held ? ' held' : ''}`} hidden
      aria-label={t('ui:rewind.handle')} aria-valuemin={0} aria-valuemax={24} aria-valuenow={until === null ? 24 : Math.max(0, Math.round(24 - (now - until) / 3_600_000))} aria-valuetext={said}
      data-tip={held ? undefined : t('ui:rewind.handle')} onPointerEnter={ready} onFocus={ready} onKeyDown={onKeyDown} onClick={(e) => e.stopPropagation()}
    >
      <span>{said}</span>
    </button>
  );
});
