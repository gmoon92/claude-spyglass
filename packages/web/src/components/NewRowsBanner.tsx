/**
 * components/NewRowsBanner.tsx — 보이지 않는 곳에 새 행이 왔다는 알림(누르면 그리로 간다)
 *
 * 스크롤하는 상자의 첫 자식으로 둔다. 높이 0 인 sticky 라 행을 밀지 않고 상자 위쪽에 겹치며, 화면이 숨으면 함께 숨는다
 * (assets/css/default-view.css .scroll-lock-banner).
 */
import type { ReactElement } from 'react';

export function NewRowsBanner({ as: Tag = 'div', id, text, onClick }: {
  /** 목록(ol) 안에서는 'li'. */
  as?: 'div' | 'li';
  id?: string;
  /** 비우면 보이지 않는다. */
  text: string | null;
  onClick: () => void;
}): ReactElement | null {
  if (text === null) return null;
  return (
    <Tag className="scroll-lock-banner visible" id={id}>
      <button type="button" className="scroll-lock-banner-btn" onClick={onClick}>{text}</button>
    </Tag>
  );
}
