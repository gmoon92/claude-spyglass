/**
 * components/pane/PaneIcon.tsx — 새 창의 그림은 둘뿐이다. 글자로 되는 곳은 글자로 쓴다
 *
 * 앱 아이콘(고리 둘과 눈금 넷)에서 떼어 낸 조각이다. 곧은 선의 가운데를 .25 에 두어 2배 화면에서 가장자리가 점에 맞는다.
 * 호출 흐름: PaneScreen → <PaneIcon name="…"/>.
 */
import type { ReactElement } from 'react';

const SHAPES = {
  left: <path d="M7 3.25a5.5 5.5 0 0 0 0 10M4 8.25h9.5" />,
  // 펼치면 세로 둘(.v)이 사라진다.
  fold: <><path d="M2.5 8.25h3.25M10.75 8.25H14" /><path className="v" d="M8.25 2.5v3.25M8.25 10.75V14" /></>,
} as const;

export function PaneIcon({ name }: { name: keyof typeof SHAPES }): ReactElement {
  return <svg className="pane-icon" viewBox="0 0 16 16" aria-hidden="true">{SHAPES[name]}</svg>;
}
