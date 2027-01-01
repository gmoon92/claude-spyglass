/**
 * components/picture/pace.ts — 그림이 얼마나 빨리 움직여도 되나.
 *
 * full 은 앞에 있는 창, slow 는 보이지만 다른 앱을 쓰는 중이거나 배터리로 쓰는 중, still 은 안 보이거나 움직이면 안 될 때다.
 * 켜 두는 앱이라 안 보이는 그림이 움직이면 배터리를 먹는다.
 *
 * 숨겨 둔 화면(app/KeepScreens)은 React 가 얼려 두어 상태가 안 온다. 그래서 상태가 아니라 부르는 것으로 알린다.
 * 덮인 창과 작아진 창은 맥에서 visibilityState 가 hidden 이 된다.
 * 배터리는 브라우저에서도 알지만, 저전력 모드는 앱이 알려 줄 때만 안다(packages/desktop main/power.js).
 */
import { prefersReducedMotion } from '../../lib/reduced-motion';

export type Pace = 'full' | 'slow' | 'still';

export interface Mood {
  /** 창이 보이고, 그림이 화면 안에 있나. */
  seen: boolean;
  /** 이 창을 쓰는 중인가. */
  front: boolean;
  /** 맥의 「동작 줄이기」. */
  calm: boolean;
  battery: boolean;
  lowPower: boolean;
}

export function paceOf({ seen, front, calm, battery, lowPower }: Mood): Pace {
  if (!seen || calm || lowPower) return 'still';
  return front && !battery ? 'full' : 'slow';
}

interface Battery extends EventTarget { charging: boolean }
interface PowerBridge { onLowPower: (tell: (on: boolean) => void) => () => void }

/** 창 하나에 하나면 된다. 그림이 여럿이어도 한 번만 묻는다. */
const power = { battery: false, lowPower: false, asked: false, tell: new Set<() => void>() };

function askPower(): void {
  if (power.asked) return;
  power.asked = true;
  const put = (next: Partial<Pick<typeof power, 'battery' | 'lowPower'>>): void => { Object.assign(power, next); power.tell.forEach((tell) => tell()); };
  void (navigator as { getBattery?: () => Promise<Battery> }).getBattery?.().then((b) => {
    const read = (): void => put({ battery: !b.charging });
    b.addEventListener('chargingchange', read);
    read();
  }, () => undefined);
  (window as { electronAPI?: { power?: PowerBridge } }).electronAPI?.power?.onLowPower((lowPower) => put({ lowPower }));
}

/** 지금의 형편. 그림이 화면 안에 있는지는 아직 모르므로 있는 것으로 본다. */
const moodNow = (onScreen = true): Mood => ({
  seen: onScreen && document.visibilityState === 'visible', front: document.hasFocus(), calm: prefersReducedMotion(), battery: power.battery, lowPower: power.lowPower,
});
export const paceNow = (): Pace => paceOf(moodNow());

/** 형편이 바뀔 때마다 부른다. 같은 것을 또 알릴 수 있다. */
export function watchPace(el: HTMLElement, tell: (pace: Pace) => void): () => void {
  askPower();
  const calm = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let onScreen = true;
  const check = (): void => tell(paceOf(moodNow(onScreen)));
  const eye = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver((entries) => { onScreen = entries.at(-1)!.isIntersecting; check(); }) : null;
  eye?.observe(el);
  power.tell.add(check);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
  window.addEventListener('blur', check);
  calm?.addEventListener('change', check);
  return () => {
    eye?.disconnect();
    power.tell.delete(check);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('focus', check);
    window.removeEventListener('blur', check);
    calm?.removeEventListener('change', check);
  };
}
