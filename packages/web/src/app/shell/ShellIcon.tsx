/**
 * app/shell/ShellIcon.tsx — 주 화면 v4 틀(상단 줄·레일·한도 칸·업데이트·고치기)이 쓰는 아이콘 한 세트
 *
 * 출처: 기획자 대장이 컨펌한 시안의 아이콘 세트(허브 `.claude/docs/design/spyglass-layout/icons.svg`) — 24 격자, 선 1.75,
 *   둥근 끝·둥근 모서리, 채움 없음, 색은 currentColor, 크기는 CSS(.icon). 모양 데이터를 그대로 옮겼다.
 *   (`wrench-fix` 는 이름과 달리 체크 모양 — 시안 그대로)
 * 책임: <ShellIcon name="home"/> → 인라인 svg. 장식이라 aria-hidden.
 * 의존성: 없음. 호출 흐름: AppRail·AppStatusBar·QuotaChip·업데이트 배지·고치기 창 → ShellIcon
 */
import type { ReactElement } from 'react';

/** 아이콘 이름 → svg 안쪽 모양(시안 icons.svg <symbol> 내용). */
const SHAPES = {
  home: <><path d="M3.5 10.5 12 3.5l8.5 7" /><path d="M5.5 9v10.5h4.5v-6h4v6h4.5V9" /></>,
  sessions: <><path d="M4 6h16" /><path d="M4 12h16" /><path d="M4 18h10" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M10.3 3.5h3.4l.5 2.4 1.7 1 2.3-.8 1.7 2.9-1.8 1.6v2l1.8 1.6-1.7 2.9-2.3-.8-1.7 1-.5 2.4h-3.4l-.5-2.4-1.7-1-2.3.8-1.7-2.9 1.8-1.6v-2L4.1 9l1.7-2.9 2.3.8 1.7-1z" /></>,
  'doc-health': <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M8 14h2l1.5-3 2 5 1.5-2h1" /></>,
  ok: <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12.2 2.4 2.4 4.6-4.8" /></>,
  warn: <><path d="M12 4 2.8 19.5h18.4z" /><path d="M12 10v4.2" /><path d="M12 17.2v.1" /></>,
  error: <><circle cx="12" cy="12" r="8.5" /><path d="m9.2 9.2 5.6 5.6M14.8 9.2l-5.6 5.6" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5" /><path d="M12 7.8v.1" /></>,
  pending: <circle cx="12" cy="12" r="8.5" strokeDasharray="3 3.2" />,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  'eye-off': <><path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.4 3.2" /><path d="M6.3 7.4A15.6 15.6 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.6-1.3" /><path d="M3.5 3.5l17 17" /><path d="M10 10.1a2.8 2.8 0 0 0 4 3.9" /></>,
  help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4" /><path d="M12 16.8v.1" /></>,
  bell: <><path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2H5z" /><path d="M10.3 21h3.4" /></>,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" /></>,
  refresh: <><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4h-4" /></>,
  'wrench-fix': <path d="m5 13 4 4 10-10" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  'chevron-right': <path d="m9.5 6 6 6-6 6" />,
  'chevron-down': <path d="m6 9.5 6 6 6-6" />,
  'arrow-left': <><path d="M19 12H5" /><path d="m11 6-6 6 6 6" /></>,
  gauge: <><path d="M4 17.5a8.5 8.5 0 1 1 16 0" /><path d="m12 13.5 3.5-4" /><circle cx="12" cy="14" r="1" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  folder: <path d="M3.5 6.5h6l2 2h9v10h-17z" />,
  live: <><circle cx="12" cy="12" r="3" /><path d="M6.8 6.8a7.3 7.3 0 0 0 0 10.4M17.2 6.8a7.3 7.3 0 0 1 0 10.4" /></>,
  blocked: <><path d="M8.3 3.5h7.4l5.3 5.3v7.4l-5.3 5.3H8.3L3 16.2V8.8z" /><path d="M8.5 12h7" /></>,
  // 문서 종류(문서 건강 문서 표 이름 앞, 5.0.1 대조 #2) — 시안 icons.svg agent·skill·terminal.
  agent: <><rect x="4.5" y="8" width="15" height="11" rx="3" /><path d="M12 4.5V8" /><path d="M9.5 13v.5M14.5 13v.5" /></>,
  skill: <><path d="M12 6.5c-1.6-1.4-4-2-7.5-2v13c3.5 0 5.9.6 7.5 2 1.6-1.4 4-2 7.5-2v-13c-3.5 0-5.9.6-7.5 2z" /><path d="M12 6.5v13" /></>,
  terminal: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="m7.5 10 3 2.5-3 2.5" /><path d="M12.5 15.5h4" /></>,
} as const;

export type ShellIconName = keyof typeof SHAPES;

/** x·y·size 는 SVG 안에 둘 때(연계 흐름 노드) — 바깥 svg 좌표로 놓는다. HTML 안에서는 쓰지 않는다. */
export function ShellIcon({ name, className = '', x, y, size }: { name: ShellIconName; className?: string; x?: number; y?: number; size?: number }): ReactElement {
  return (
    <svg
      className={`icon${className ? ` ${className}` : ''}`}
      {...(size !== undefined ? { x, y, width: size, height: size } : {})}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {SHAPES[name]}
    </svg>
  );
}

/** 제품 이름 앞 렌즈(시안 lens() — 아이콘 세트 밖의 인라인 그림). */
export function Lens(): ReactElement {
  return (
    <span className="lens" aria-hidden="true">
      <svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="11" /><circle cx="16" cy="16" r="6" /><path d="M16 2v7m0 14v7M2 16h7m14 0h7" /></svg>
    </span>
  );
}
