/**
 * components/pane/PaneIcon.tsx — 새 창의 그림. 여덟을 넘기지 않고, 글자로 충분하면 두지 않는다
 *
 * 굵기와 끝 모양은 CSS(--win-icon-*)에 있다. 그림을 바꿀 때는 이 파일만 고친다.
 * 호출 흐름: SideMenu · PaneScreen → <PaneIcon name="…"/>.
 */
import type { ReactElement } from 'react';

const SHAPES = {
  gear: <><circle cx="12" cy="12" r="3" /><path d="M10.3 3.5h3.4l.5 2.4 1.7 1 2.3-.8 1.7 2.9-1.8 1.6v2l1.8 1.6-1.7 2.9-2.3-.8-1.7 1-.5 2.4h-3.4l-.5-2.4-1.7-1-2.3.8-1.7-2.9 1.8-1.6v-2L4.1 9l1.7-2.9 2.3.8 1.7-1z" /></>,
  left: <path d="m14.5 6-6 6 6 6" />,
  right: <path d="m9.5 6 6 6-6 6" />,
  down: <path d="m6 9.5 6 6 6-6" />,
} as const;

export function PaneIcon({ name }: { name: keyof typeof SHAPES }): ReactElement {
  return <svg className="pane-icon" viewBox="0 0 24 24" aria-hidden="true">{SHAPES[name]}</svg>;
}
