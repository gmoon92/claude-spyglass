/** lib/reduced-motion.ts — 맥의 「동작 줄이기」. CSS 는 app-feel.css 가 끄고, 코드로 움직이는 것은 여기에 묻는다. */

/** 켜져 있는가. 브라우저가 아니거나 matchMedia 가 없으면 false. */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** scrollTo·scrollIntoView 의 behavior. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}
