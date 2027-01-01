/**
 * tools/readme-shots/page.ts — 찍을 창 안에서 도는 코드. 글로 넘기므로 바깥 것을 쓰지 않는다.
 */
import type { Lang, Scene } from './scenes';

/** 화면의 코드보다 먼저: 시각을 옮기고, 언어와 테마와 패널을 정하고, 마우스, 초점, 스크롤 막대가 그림에 남지 않게 한다. */
export function early(lang: Lang, scene: Pick<Scene, 'theme' | 'panels'>, shift: number): string {
  const kept = {
    'spyglass:lang': lang, 'spyglass:theme': scene.theme,
    ...(scene.panels && { 'spyglass:panels': JSON.stringify({ on: scene.panels }) }),
  };
  return `(() => {
    const Real = Date, now = () => Real.now() + ${shift};
    window.Date = new Proxy(Real, {
      construct: (t, a, self) => Reflect.construct(t, a.length === 0 ? [now()] : a, self),
      apply: () => new Real(now()).toString(),
      get: (t, k) => (k === 'now' ? now : Reflect.get(t, k)),
    });
    if (location.protocol.startsWith('http')) { localStorage.clear(); for (const [k, v] of Object.entries(${JSON.stringify(kept)})) localStorage.setItem(k, v); }
    addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style');
      s.textContent = '* { pointer-events: none !important } *:focus, *:focus-visible { outline: none !important } ::-webkit-scrollbar { display: none }';
      document.head.append(s);
    });
  })()`;
}

/** 보이는 글과, 얹으면 나올 글. 그림(canvas)에 칠한 글은 들어 있지 않다. */
export const WORDS = `[document.body.innerText, ...[...document.querySelectorAll('[aria-label],[title],[placeholder],[data-tip],[data-tip-title]')]
  .flatMap((e) => ['aria-label', 'title', 'placeholder', 'data-tip', 'data-tip-title'].map((k) => e.getAttribute(k) ?? ''))].join('\\n')`;

/** 작은 창의 둘레. 창 그림의 자리를 [왼쪽, 위, 너비, 높이] 로 답한다. 제목 막대는 창의 높이에서 잰다. */
export const MENUBAR = `(() => {
  document.documentElement.style.background = '#17181c'; document.body.style.padding = '32px';
  const box = document.getElementById('menubar'); box.style.width = '320px';
  return JSON.stringify([0, 0, 384, Math.ceil(box.getBoundingClientRect().height) + 64]);
})()`;
