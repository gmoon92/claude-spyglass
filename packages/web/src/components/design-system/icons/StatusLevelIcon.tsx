/**
 * design-system/icons/StatusLevelIcon.tsx — 상태 한 칸 아이콘(정상·주의·막힘)
 *
 * 설정 줄의 상태를 글자 기호 대신 아이콘으로 보인다(5.0.0 디자이너 4 대조 #8). 모양은 시안 아이콘 묶음
 * (허브 .claude/docs/design/spyglass-layout/icons.svg 의 ok·warn·error)과 같다. 막힘은 상단 칩(ShellIcon error)과 같은
 * 원 + ✕ 다 — 예전 팔각형(blocked)은 칩과 달라 보였다(5.1 C11 W5). 색은 currentColor —
 * 감싼 칸이 상태 토큰(--success·--warn·--danger-red)을 준다.
 *
 * @module design-system/icons/StatusLevelIcon
 */
import type { ReactElement } from 'react';

export type StatusLevelName = 'ok' | 'warn' | 'error';

/** ok → 확인, warn → 주의, error → 막힘(원 + ✕). */
export function StatusLevelIcon({ level, size = 16 }: { level: StatusLevelName; size?: number }): ReactElement {
  const name = level === 'ok' ? 'ok' : level === 'warn' ? 'warn' : 'error';
  return (
    <svg
      data-status-icon={name}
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
      {name === 'ok' ? (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="m8.5 12.2 2.4 2.4 4.6-4.8" />
        </>
      ) : name === 'warn' ? (
        <>
          <path d="M12 4 2.8 19.5h18.4z" />
          <path d="M12 10v4.2" />
          <path d="M12 17.2v.1" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="m9.2 9.2 5.6 5.6M14.8 9.2l-5.6 5.6" />
        </>
      )}
    </svg>
  );
}
