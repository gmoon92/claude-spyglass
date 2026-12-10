/**
 * design-system/icons/Globe.tsx — 지구(언어) 아이콘
 *
 * 설정 화면 카드의 언어 줄 머리 아이콘(5.0.1 대조 ST6). 모양은 시안 아이콘 묶음
 * (허브 .claude/docs/design/spyglass-layout/icons.svg 의 globe)과 같다. 색은 currentColor.
 *
 * @module design-system/icons/Globe
 */
import type { ReactElement } from 'react';

export function Globe({ size = 16 }: { size?: number }): ReactElement {
  return (
    <svg
      data-icon="globe"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17" />
      <path d="M12 3.5c2.3 2.3 3.5 5.2 3.5 8.5s-1.2 6.2-3.5 8.5c-2.3-2.3-3.5-5.2-3.5-8.5S9.7 5.8 12 3.5z" />
    </svg>
  );
}
