/**
 * features/browse/skeleton-rows.tsx — 세션 화면 두 표(왼쪽 목록·「모든 세션」)의 첫 응답 전 행
 *
 * 책임: 값이 온 뒤의 행과 같은 칸·같은 줄 높이로 자리를 채운다. 행 수를 모르므로 화면 높이를 덮을 만큼 그린다
 *   (표는 자기 칸 안에서 스크롤하므로 넘쳐도 바깥 틀은 그대로다).
 *   스켈레톤을 글자 줄 안의 inline-block 으로 두어 줄 높이가 글자 행과 같다.
 *
 * 의존성: components/Skeleton, 행 CSS(left-panel.css .session-list-row · default-view.css #feedBody).
 * 호출 흐름: BrowseSidebar → <SessionSkeletonRows/> · SessionsLayout → <FeedSkeletonRows/>
 */
import type { CSSProperties, ReactElement } from 'react';
import { Skeleton } from '../../components/Skeleton';

/** 행 높이(px) — 화면을 덮을 행 수를 셀 때만 쓴다. 실제 높이는 CSS 가 정한다. */
const SESSION_ROW_PX = 64;
const FEED_ROW_PX = 39;

const INLINE: CSSProperties = { display: 'inline-block' };

function rowsToFill(rowPx: number): number[] {
  const height = (typeof window === 'undefined' ? 0 : window.innerHeight) || 900;
  return Array.from({ length: Math.ceil(height / rowPx) }, (_, i) => i);
}

/** 왼쪽 목록 행 — SessionListRow 와 같은 세 칸, 첫 칸은 세 줄. */
export function SessionSkeletonRows(): ReactElement {
  return (
    <>
      {rowsToFill(SESSION_ROW_PX).map((i) => (
        <tr key={i} className="sk-session-row session-list-row" aria-busy="true">
          <td className="session-list-main">
            <div className="session-list-title"><Skeleton width="72%" /></div>
            <div className="session-list-work"><Skeleton variant="line-sm" width="40%" /></div>
            <div className="session-list-meta"><Skeleton variant="line-sm" width="56%" /></div>
          </td>
          <td className="session-list-ctx num"><Skeleton width={28} style={INLINE} /></td>
          <td className="session-list-usage num"><Skeleton width={32} /></td>
        </tr>
      ))}
    </>
  );
}

/** 「모든 세션」 표 칸 — RequestRow 와 같은 data-cell 이라 좁은 폭에서 숨는 열도 같이 숨는다. 폭 0 은 빈 칸. */
const FEED_CELLS: ReadonlyArray<readonly [cell: string, className: string, width: string]> = [
  ['time', 'cell-time num', '80%'],
  ['action', 'cell-action', '80%'],
  ['target', 'cell-target', '60%'],
  ['model', 'cell-model', '80%'],
  ['msg', 'cell-msg', '64%'],
  ['in', 'cell-token num', ''],
  ['out', 'cell-token num', ''],
  ['cache', 'cell-token num', ''],
  ['duration', 'cell-token num', '50%'],
  ['sess', 'cell-sess', '80%'],
];

export function FeedSkeletonRows(): ReactElement {
  return (
    <>
      {rowsToFill(FEED_ROW_PX).map((i) => (
        <tr key={i} className="sk-feed-row" aria-busy="true">
          {FEED_CELLS.map(([cell, className, width]) => (
            <td key={cell} className={className} data-cell={cell}>
              {width ? <Skeleton width={width} style={INLINE} /> : null}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
