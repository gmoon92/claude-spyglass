/**
 * components/ScreenPortal.tsx — 화면이 띄우는 창·알림·팝오버를 body 에 그린다(화면이 보일 때만)
 *
 * 떠난 화면은 떼지 않고 숨겨 두는데(app/KeepScreens), 숨김은 body 에 띄운 것에는 닿지 않는다.
 * 여기서 화면이 보이는지 직접 보고, 숨는 그 그리기에서 함께 뗀다.
 * 화면 안에서는 createPortal 을 바로 쓰지 않고 이것을 쓴다(시험: __tests__/screen-portal.test.tsx).
 */
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useScreen } from '../lib/screen-visible';

export interface ScreenPortalProps {
  children: ReactNode;
  /** 띄울 곳. 기본 document.body. */
  container?: Element | null;
}

export function ScreenPortal({ children, container }: ScreenPortalProps): ReactNode {
  const { visible } = useScreen();
  if (!visible) return null;
  const host = container ?? (typeof document === 'undefined' ? null : document.body);
  return host ? createPortal(children, host) : children;
}
